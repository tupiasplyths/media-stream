package processor

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/media/transcoder/internal/config"
	"github.com/media/transcoder/internal/ffmpeg"
	"github.com/media/transcoder/internal/queue"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

type qualityConfig struct {
	bitrate    int
	resolution string
}

var qualityConfigs = map[string]qualityConfig{
	"480p":  {1000, "854x480"},
	"720p":  {2500, "1280x720"},
	"1080p": {5000, "1920x1080"},
}

type Processor struct {
	cfg    *config.Config
	db     *pgxpool.Pool
	minio  *minio.Client
	ffmpeg *ffmpeg.FFmpeg
	queue  *queue.Queue
	ctx    context.Context
}

func New(cfg *config.Config) (*Processor, error) {
	db, err := pgxpool.New(context.Background(), cfg.DatabaseURL)
	if err != nil {
		return nil, fmt.Errorf("failed to connect to database: %w", err)
	}

	minioClient, err := minio.New(cfg.MinIO.Endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(cfg.MinIO.AccessKey, cfg.MinIO.SecretKey, ""),
		Secure: cfg.MinIO.UseSSL,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to create minio client: %w", err)
	}

	return &Processor{
		cfg:    cfg,
		db:     db,
		minio:  minioClient,
		ffmpeg: ffmpeg.New(cfg.FfmpegBin),
		queue:  queue.New(cfg),
		ctx:    context.Background(),
	}, nil
}

// Start consumes jobs until ctx is cancelled. The context aborts in-flight
// ffmpeg/DB/MinIO work so shutdown is prompt; the failed job is requeued by
// HandleFailedJob. Only dead-lettered jobs mark the video failed — transient
// errors just retry.
func (p *Processor) Start(ctx context.Context) {
	p.ctx = ctx
	log.Println("Starting transcoder...")

	jobs := p.queue.SubscribeTranscode(ctx)

	for job := range jobs {
		if err := p.processJob(job); err != nil {
			log.Printf("Processing failed for video %s: %v", job.VideoID, err)
			final, handleErr := p.queue.HandleFailedJob(ctx, job)
			if handleErr != nil {
				log.Printf("Failed to handle failure for %s: %v", job.VideoID, handleErr)
			}
			if final {
				if markErr := p.markVideoFailed(job.VideoID); markErr != nil {
					log.Printf("Failed to mark video %s as failed: %v", job.VideoID, markErr)
				}
			}
		}
	}
	log.Println("Transcoder stopped")
}

func (p *Processor) processJob(job *queue.TranscodeJob) error {
	log.Printf("Processing video %s", job.VideoID)

	tmpDir, err := os.MkdirTemp("", fmt.Sprintf("transcode-%s", job.VideoID))
	if err != nil {
		return fmt.Errorf("failed to create temp dir: %w", err)
	}
	defer os.RemoveAll(tmpDir)

	inputPath := filepath.Join(tmpDir, "input.mp4")
	if err := p.downloadFromMinIO(job.SourcePath, inputPath); err != nil {
		return fmt.Errorf("download failed: %w", err)
	}

	duration, err := p.ffmpeg.GetDuration(p.ctx, inputPath)
	if err != nil {
		return fmt.Errorf("get duration failed: %w", err)
	}

	thumbnails := map[string]string{}
	for _, ts := range []float64{5, 15, 30} {
		if ts > duration {
			continue
		}
		thumbPath := filepath.Join(tmpDir, fmt.Sprintf("thumb_%d.jpg", int(ts)))
		if err := p.ffmpeg.GenerateThumbnail(p.ctx, inputPath, thumbPath, ts); err != nil {
			log.Printf("Failed to generate thumbnail: %v", err)
			continue
		}

		minioPath := fmt.Sprintf("videos/%s/thumbnails/thumb_%d.jpg", job.VideoID, int(ts))
		if err := p.uploadToMinIO(minioPath, thumbPath); err != nil {
			log.Printf("Failed to upload thumbnail: %v", err)
			continue
		}
		thumbnails[fmt.Sprintf("%d", int(ts))] = minioPath
	}

	var (
		mu            sync.Mutex
		renditions    []map[string]interface{}
		failedRendits []string
		wg            sync.WaitGroup
	)

	requested := 0
	for _, quality := range job.Qualities {
		cfg, ok := qualityConfigs[quality]
		if !ok {
			continue
		}
		requested++
		wg.Add(1)
		go func(quality string, cfg qualityConfig) {
			defer wg.Done()
			if err := p.transcodeRendition(job.VideoID, tmpDir, inputPath, quality, cfg); err != nil {
				log.Printf("Rendition %s failed for video %s: %v", quality, job.VideoID, err)
				mu.Lock()
				failedRendits = append(failedRendits, fmt.Sprintf("%s: %v", quality, err))
				mu.Unlock()
				return
			}
			minioDir := fmt.Sprintf("videos/%s/hls/%s", job.VideoID, quality)
			mu.Lock()
			renditions = append(renditions, map[string]interface{}{
				"quality":  quality,
				"codec":    "h264",
				"bitrate":  cfg.bitrate,
				"filePath": fmt.Sprintf("%s/playlist.m3u8", minioDir),
				"status":   "ready",
			})
			mu.Unlock()
		}(quality, cfg)
	}
	wg.Wait()

	if len(failedRendits) > 0 {
		return fmt.Errorf("rendition failures (%d/%d): %s", len(failedRendits), requested, strings.Join(failedRendits, "; "))
	}
	if len(renditions) == 0 {
		return fmt.Errorf("no known qualities requested (wanted %v, have %v)", job.Qualities, mapKeys(qualityConfigs))
	}

	masterPlaylist := "#EXTM3U\n"
	for _, r := range renditions {
		masterPlaylist += fmt.Sprintf("#EXT-X-STREAM-INF:BANDWIDTH=%d\n", r["bitrate"].(int)*1000)
		masterPlaylist += fmt.Sprintf("%s/playlist.m3u8\n", r["quality"].(string))
	}

	masterPath := filepath.Join(tmpDir, "master.m3u8")
	if err := os.WriteFile(masterPath, []byte(masterPlaylist), 0644); err != nil {
		return fmt.Errorf("failed to write master playlist: %w", err)
	}

	masterMinioPath := fmt.Sprintf("videos/%s/hls/master.m3u8", job.VideoID)
	if err := p.uploadToMinIO(masterMinioPath, masterPath); err != nil {
		return fmt.Errorf("failed to upload master playlist: %w", err)
	}

	if err := p.updateVideoComplete(job.VideoID, masterMinioPath, int(duration), thumbnails, renditions); err != nil {
		return fmt.Errorf("failed to update video complete: %w", err)
	}

	log.Printf("Video %s processing complete", job.VideoID)
	return nil
}

// transcodeRendition produces one quality's HLS playlist + segments and
// uploads them. Any error means the rendition must not be advertised as ready.
func (p *Processor) transcodeRendition(videoID, tmpDir, inputPath, quality string, cfg qualityConfig) error {
	playlistDir := filepath.Join(tmpDir, quality)
	if err := os.MkdirAll(playlistDir, 0755); err != nil {
		return fmt.Errorf("create dir: %w", err)
	}
	playlistPath := filepath.Join(playlistDir, "playlist.m3u8")

	if err := p.ffmpeg.Transcode(p.ctx, inputPath, playlistPath, cfg.bitrate, cfg.resolution); err != nil {
		return fmt.Errorf("transcode: %w", err)
	}

	minioDir := fmt.Sprintf("videos/%s/hls/%s", videoID, quality)

	files, err := os.ReadDir(playlistDir)
	if err != nil {
		return fmt.Errorf("read dir: %w", err)
	}

	for _, file := range files {
		if file.IsDir() {
			continue
		}
		filePath := filepath.Join(playlistDir, file.Name())
		if err := p.uploadToMinIO(fmt.Sprintf("%s/%s", minioDir, file.Name()), filePath); err != nil {
			return fmt.Errorf("upload segment %s: %w", file.Name(), err)
		}
	}
	return nil
}

func mapKeys(m map[string]qualityConfig) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	return keys
}

func (p *Processor) downloadFromMinIO(path, localPath string) error {
	obj, err := p.minio.GetObject(p.ctx, p.cfg.MinIO.Bucket, path, minio.GetObjectOptions{})
	if err != nil {
		return fmt.Errorf("GetObject failed: %w", err)
	}
	defer obj.Close()

	file, err := os.Create(localPath)
	if err != nil {
		return fmt.Errorf("create file failed: %w", err)
	}
	defer file.Close()

	_, err = file.ReadFrom(obj)
	if err != nil {
		return fmt.Errorf("read from object failed: %w", err)
	}
	return nil
}

func (p *Processor) uploadToMinIO(path, localPath string) error {
	file, err := os.Open(localPath)
	if err != nil {
		return fmt.Errorf("open file failed: %w", err)
	}
	defer file.Close()

	stat, err := file.Stat()
	if err != nil {
		return fmt.Errorf("stat failed: %w", err)
	}

	ext := strings.ToLower(filepath.Ext(path))
	contentType := "application/octet-stream"
	switch ext {
	case ".m3u8":
		contentType = "application/vnd.apple.mpegurl"
	case ".ts":
		contentType = "video/mp2t"
	case ".jpg", ".jpeg":
		contentType = "image/jpeg"
	}

	_, err = p.minio.PutObject(p.ctx, p.cfg.MinIO.Bucket, path, file, stat.Size(), minio.PutObjectOptions{ContentType: contentType})
	if err != nil {
		return fmt.Errorf("PutObject failed: %w", err)
	}
	return nil
}

func (p *Processor) updateVideoComplete(videoId, manifestUrl string, duration int, thumbnails map[string]string, renditions []map[string]interface{}) error {
	ctx := p.ctx

	tx, err := p.db.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx failed: %w", err)
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx, `UPDATE videos SET status = 'ready', "manifestUrl" = $1, duration = $2, thumbnails = $3, "updatedAt" = now() WHERE id = $4`, manifestUrl, duration, thumbnails, videoId)
	if err != nil {
		return fmt.Errorf("update video failed: %w", err)
	}

	if tag.RowsAffected() == 0 {
		return fmt.Errorf("video not found")
	}

	// retries after partial completion must not duplicate renditions
	if _, err := tx.Exec(ctx, `DELETE FROM renditions WHERE "videoId" = $1`, videoId); err != nil {
		return fmt.Errorf("clear renditions failed: %w", err)
	}

	for _, r := range renditions {
		_, err = tx.Exec(ctx, `INSERT INTO renditions (id, "videoId", quality, codec, bitrate, "filePath", status) VALUES ($1, $2, $3, $4, $5, $6, $7)`, generateUUID(), videoId, r["quality"], r["codec"], r["bitrate"], r["filePath"], r["status"])
		if err != nil {
			return fmt.Errorf("insert rendition failed: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit failed: %w", err)
	}
	return nil
}

func (p *Processor) markVideoFailed(videoId string) error {
	// detached context: this best-effort write should survive a shutdown
	ctx := context.WithoutCancel(p.ctx)
	_, err := p.db.Exec(ctx, `UPDATE videos SET status = 'failed', "updatedAt" = now() WHERE id = $1`, videoId)
	if err != nil {
		return fmt.Errorf("mark failed failed: %w", err)
	}
	return nil
}

func (p *Processor) Close() {
	p.db.Close()
	p.queue.Close()
}

func generateUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
