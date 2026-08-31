package queue

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"time"

	"github.com/media/transcoder/internal/config"
	"github.com/redis/go-redis/v9"
)

type TranscodeJob struct {
	VideoID    string   `json:"videoId"`
	SourcePath string   `json:"sourcePath"`
	Qualities  []string `json:"qualities"`
	Attempts   int      `json:"attempts,omitempty"`
}

type Queue struct {
	client *redis.Client
	ctx    context.Context
}

func New(cfg *config.Config) *Queue {
	var client *redis.Client
	if strings.HasPrefix(cfg.RedisURL, "redis://") || strings.HasPrefix(cfg.RedisURL, "rediss://") {
		opts, err := redis.ParseURL(cfg.RedisURL)
		if err != nil {
			log.Printf("Failed to parse REDIS_URL %q: %v, falling back to Addr", cfg.RedisURL, err)
			client = redis.NewClient(&redis.Options{
				Addr: cfg.RedisURL,
			})
		} else {
			client = redis.NewClient(opts)
		}
	} else {
		client = redis.NewClient(&redis.Options{
			Addr:     cfg.RedisURL,
			Password: "",
			DB:       0,
		})
	}
	return &Queue{
		client: client,
		ctx:    context.Background(),
	}
}

func (q *Queue) SetContext(ctx context.Context) {
	q.ctx = ctx
}

func (q *Queue) WithContext(ctx context.Context) *Queue {
	q.ctx = ctx
	return q
}

func (q *Queue) HandleFailedJob(job *TranscodeJob) error {
	if job.Attempts < 3 {
		job.Attempts++
		backoff := time.Duration(5*job.Attempts) * time.Second
		log.Printf("Requeuing job %s (attempt %d) after %v", job.VideoID, job.Attempts, backoff)
		time.Sleep(backoff)
		data, err := json.Marshal(job)
		if err != nil {
			return err
		}
		return q.client.LPush(q.ctx, "transcode", data).Err()
	}
	data, err := json.Marshal(job)
	if err != nil {
		return err
	}
	log.Printf("Job %s exceeded max attempts, moving to dead letter", job.VideoID)
	return q.client.LPush(q.ctx, "transcode:dead", data).Err()
}

func (q *Queue) PushRawToDead(payload string) error {
	return q.client.LPush(q.ctx, "transcode:dead", payload).Err()
}

func (q *Queue) SubscribeTranscode() <-chan *TranscodeJob {
	jobs := make(chan *TranscodeJob)

	go func() {
		defer close(jobs)
		for {
			result, err := q.client.BRPop(q.ctx, 0, "transcode").Result()
			if err != nil {
				if q.ctx.Err() != nil {
					log.Println("Queue context cancelled, stopping consumer")
					return
				}
				log.Printf("Error from queue: %v", err)
				continue
			}

			if len(result) < 2 {
				continue
			}

			payload := result[1]
			var job TranscodeJob
			if err := json.Unmarshal([]byte(payload), &job); err != nil {
				log.Printf("Error unmarshaling job: %v, moving to dead letter", err)
				if err2 := q.client.LPush(q.ctx, "transcode:dead", payload).Err(); err2 != nil {
					log.Printf("Failed to push to dead letter: %v", err2)
				}
				continue
			}

			jobs <- &job
		}
	}()

	return jobs
}

func (q *Queue) Close() {
	q.client.Close()
}
