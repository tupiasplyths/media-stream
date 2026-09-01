package main

import (
	"context"
	"log"
	"os/signal"
	"syscall"

	"github.com/media/transcoder/internal/config"
	"github.com/media/transcoder/internal/processor"
)

func main() {
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	p, err := processor.New(cfg)
	if err != nil {
		log.Fatalf("Failed to create processor: %v", err)
	}
	defer p.Close()

	// Start consumes jobs until ctx is cancelled (SIGINT/SIGTERM)
	log.Println("Transcoder started")
	p.Start(ctx)
	log.Println("Transcoder shutdown complete")
}
