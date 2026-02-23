package processor

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/media/transcoder/internal/config"
	"github.com/media/transcoder/internal/ffmpeg"
	"github.com/media/transcoder/internal/queue"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

type Processor struct {
	cfg    *config.Config
	db     *pgxpool.Pool
	minio  *minio.Client
	ffmpeg *ffmpeg.FFmpeg
	queue  *queue.Queue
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
		ffmpeg: ffmpeg.New("ffmpeg"),
		queue:  queue.New(cfg),
	}, nil
}

func (p *Processor) Start() {
	log.Println("Starting transcoder...")

	jobs := p.queue.SubscribeTranscode()

	for job := range jobs {
		p.processJob(job)
	}
}

func (p *Processor) processJob(job *queue.TranscodeJob) {
	log.Printf("Processing video %s", job.VideoID)

	tmpDir, err := os.MkdirTemp("", fmt.Sprintf("transcode-%s", job.VideoID))
	if err != nil {
		log.Printf("Failed to create temp dir: %v", err)
		return
	}
	defer os.RemoveAll(tmpDir)

	inputPath := filepath.Join(tmpDir, "input.mp4")
	if err := p.downloadFromMinIO(job.SourcePath, inputPath); err != nil {
		log.Printf("Failed to download video: %v", err)
		p.markVideoFailed(job.VideoID)
		return
	}

	duration, err := p.ffmpeg.GetDuration(inputPath)
	if err != nil {
		log.Printf("Failed to get video duration: %v", err)
		p.markVideoFailed(job.VideoID)
		return
	}

	thumbnails := map[string]string{}
	for _, ts := range []float64{5, 15, 30} {
		if ts > duration {
			continue
		}
		thumbPath := filepath.Join(tmpDir, fmt.Sprintf("thumb_%d.jpg", int(ts)))
		if err := p.ffmpeg.GenerateThumbnail(inputPath, thumbPath, ts); err != nil {
			log.Printf("Failed to generate thumbnail: %v", err)
			continue
		}

		minioPath := fmt.Sprintf("videos/%s/thumbnails/thumb_%d.jpg", job.VideoID, int(ts))
		if err := p.uploadToMinIO(minioPath, thumbPath); err != nil {
			log.Printf("Failed to upload thumbnail: %v", err)
			continue
		}
		thumbnails[fmt.Sprintf("%d", int(ts))] = p.getPublicUrl(minioPath)
	}

	qualityConfigs := map[string]struct {
		bitrate    int
		resolution string
	}{
		"480p":  {1000, "854x480"},
		"720p":  {2500, "1280x720"},
		"1080p": {5000, "1920x1080"},
	}

	renditions := []map[string]interface{}{}
	for _, quality := range job.Qualities {
		config, ok := qualityConfigs[quality]
		if !ok {
			continue
		}

		playlistDir := filepath.Join(tmpDir, quality)
		os.MkdirAll(playlistDir, 0755)
		playlistPath := filepath.Join(playlistDir, "playlist.m3u8")

		if err := p.ffmpeg.Transcode(inputPath, playlistPath, quality, config.bitrate, config.resolution); err != nil {
			log.Printf("Failed to transcode to %s: %v", quality, err)
			continue
		}

		minioDir := fmt.Sprintf("videos/%s/hls/%s", job.VideoID, quality)

		files, err := os.ReadDir(playlistDir)
		if err != nil {
			log.Printf("Failed to read playlist dir: %v", err)
			continue
		}

		for _, file := range files {
			if file.IsDir() {
				continue
			}
			filePath := filepath.Join(playlistDir, file.Name())
			if err := p.uploadToMinIO(fmt.Sprintf("%s/%s", minioDir, file.Name()), filePath); err != nil {
				log.Printf("Failed to upload segment: %v", err)
			}
		}

		renditions = append(renditions, map[string]interface{}{
			"quality":  quality,
			"codec":    "h264",
			"bitrate":  config.bitrate,
			"filePath": fmt.Sprintf("%s/playlist.m3u8", minioDir),
			"status":   "ready",
		})
	}

	masterPlaylist := "#EXTM3U\n"
	for _, r := range renditions {
		masterPlaylist += fmt.Sprintf("#EXT-X-STREAM-INF:BANDWIDTH=%d\n", r["bitrate"].(int)*1000)
		masterPlaylist += fmt.Sprintf("hls/%s/playlist.m3u8\n", r["quality"].(string))
	}

	masterPath := filepath.Join(tmpDir, "master.m3u8")
	if err := os.WriteFile(masterPath, []byte(masterPlaylist), 0644); err != nil {
		log.Printf("Failed to write master playlist: %v", err)
		p.markVideoFailed(job.VideoID)
		return
	}

	masterMinioPath := fmt.Sprintf("videos/%s/hls/master.m3u8", job.VideoID)
	if err := p.uploadToMinIO(masterMinioPath, masterPath); err != nil {
		log.Printf("Failed to upload master playlist: %v", err)
		p.markVideoFailed(job.VideoID)
		return
	}

	if err := p.updateVideoComplete(job.VideoID, p.getPublicUrl(masterMinioPath), int(duration), thumbnails, renditions); err != nil {
		log.Printf("Failed to update video status: %v", err)
		return
	}

	log.Printf("Video %s processing complete", job.VideoID)
}

func (p *Processor) downloadFromMinIO(path, localPath string) error {
	obj, err := p.minio.GetObject(context.Background(), p.cfg.MinIO.Bucket, path, minio.GetObjectOptions{})
	if err != nil {
		return err
	}
	defer obj.Close()

	file, err := os.Create(localPath)
	if err != nil {
		return err
	}
	defer file.Close()

	_, err = file.ReadFrom(obj)
	return err
}

func (p *Processor) uploadToMinIO(path, localPath string) error {
	file, err := os.Open(localPath)
	if err != nil {
		return err
	}
	defer file.Close()

	stat, err := file.Stat()
	if err != nil {
		return err
	}

	_, err = p.minio.PutObject(context.Background(), p.cfg.MinIO.Bucket, path, file, stat.Size(), minio.PutObjectOptions{})
	return err
}

func (p *Processor) getPublicUrl(path string) string {
	protocol := "http"
	if p.cfg.MinIO.UseSSL {
		protocol = "https"
	}
	return fmt.Sprintf("%s://%s/%s/%s", protocol, p.cfg.MinIO.Endpoint, p.cfg.MinIO.Bucket, path)
}

func (p *Processor) updateVideoComplete(videoId, manifestUrl string, duration int, thumbnails map[string]string, renditions []map[string]interface{}) error {
	ctx := context.Background()

	tx, err := p.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx, "UPDATE videos SET status = 'ready', manifest_url = $1, duration = $2, thumbnails = $3 WHERE id = $4", manifestUrl, duration, thumbnails, videoId)
	if err != nil {
		return err
	}

	if tag.RowsAffected() == 0 {
		return fmt.Errorf("video not found")
	}

	for _, r := range renditions {
		_, err = tx.Exec(ctx, "INSERT INTO renditions (id, video_id, quality, codec, bitrate, file_path, status) VALUES ($1, $2, $3, $4, $5, $6, $7)", generateUUID(), videoId, r["quality"], r["codec"], r["bitrate"], r["filePath"], r["status"])
		if err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (p *Processor) markVideoFailed(videoId string) error {
	_, err := p.db.Exec(context.Background(), "UPDATE videos SET status = 'failed' WHERE id = $1", videoId)
	return err
}

func (p *Processor) Close() {
	p.db.Close()
	p.queue.Close()
}

func generateUUID() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}
