package queue

import (
	"context"
	"encoding/json"
	"log"

	"github.com/media/transcoder/internal/config"
	"github.com/redis/go-redis/v9"
)

type TranscodeJob struct {
	VideoID    string   `json:"videoId"`
	SourcePath string   `json:"sourcePath"`
	Qualities  []string `json:"qualities"`
}

type Queue struct {
	client *redis.Client
	ctx    context.Context
}

func New(cfg *config.Config) *Queue {
	return &Queue{
		client: redis.NewClient(&redis.Options{
			Addr:     cfg.RedisURL,
			Password: "",
			DB:       0,
		}),
		ctx: context.Background(),
	}
}

func (q *Queue) SubscribeTranscode() <-chan *TranscodeJob {
	jobs := make(chan *TranscodeJob)

	go func() {
		for {
			result, err := q.client.BRPop(q.ctx, 0, "transcode").Result()
			if err != nil {
				log.Printf("Error from queue: %v", err)
				continue
			}

			if len(result) < 2 {
				continue
			}

			var job TranscodeJob
			if err := json.Unmarshal([]byte(result[1]), &job); err != nil {
				log.Printf("Error unmarshaling job: %v", err)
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
