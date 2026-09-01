package queue

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/media/transcoder/internal/config"
	"github.com/redis/go-redis/v9"
)

const maxAttempts = 3

type TranscodeJob struct {
	VideoID    string   `json:"videoId"`
	SourcePath string   `json:"sourcePath"`
	Qualities  []string `json:"qualities"`
	Attempts   int      `json:"attempts,omitempty"`
}

type Queue struct {
	client *redis.Client
	// tracks pending delayed requeues so Close doesn't drop them
	requeueWg sync.WaitGroup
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
	}
}

// HandleFailedJob requeues a failed job with backoff, or moves it to the dead
// letter list once attempts are exhausted. It reports whether the job is final
// (dead-lettered) so the caller can mark the video as failed.
//
// The delayed requeue runs off the consumer loop so the worker keeps processing
// other jobs in the meantime. If the context is cancelled first (shutdown), the
// job is requeued immediately with a live context so the popped job is not lost.
func (q *Queue) HandleFailedJob(ctx context.Context, job *TranscodeJob) (final bool, err error) {
	data, err := json.Marshal(job)
	if err != nil {
		return false, err
	}
	if job.Attempts >= maxAttempts {
		log.Printf("Job %s exceeded max attempts, moving to dead letter", job.VideoID)
		// detached context: the dead-letter write must survive shutdown
		return true, q.client.LPush(context.WithoutCancel(ctx), "transcode:dead", data).Err()
	}

	retry := *job
	retry.Attempts++
	backoff := time.Duration(5*retry.Attempts) * time.Second
	log.Printf("Requeuing job %s (attempt %d/%d) in %v", job.VideoID, retry.Attempts, maxAttempts, backoff)

	q.requeueWg.Add(1)
	go func() {
		defer q.requeueWg.Done()
		timer := time.NewTimer(backoff)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			log.Printf("Shutting down, requeuing job %s immediately", job.VideoID)
		}
		// redis calls fail on a cancelled context, so detach it
		pushCtx := context.WithoutCancel(ctx)
		if err := q.client.LPush(pushCtx, "transcode", data).Err(); err != nil {
			log.Printf("Failed to requeue job %s: %v", job.VideoID, err)
		}
	}()
	return false, nil
}

func (q *Queue) PushRawToDead(ctx context.Context, payload string) error {
	return q.client.LPush(ctx, "transcode:dead", payload).Err()
}

func (q *Queue) SubscribeTranscode(ctx context.Context) <-chan *TranscodeJob {
	jobs := make(chan *TranscodeJob)

	go func() {
		defer close(jobs)
		for {
			result, err := q.client.BRPop(ctx, 0, "transcode").Result()
			if err != nil {
				if ctx.Err() != nil {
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
				if err2 := q.client.LPush(ctx, "transcode:dead", payload).Err(); err2 != nil {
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
	// give pending delayed requeues a chance to land before closing redis
	done := make(chan struct{})
	go func() {
		q.requeueWg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		log.Println("Timed out waiting for pending requeues")
	}
	q.client.Close()
}
