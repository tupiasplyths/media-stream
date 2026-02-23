package main

import (
	"log"

	"github.com/media/transcoder/internal/config"
	"github.com/media/transcoder/internal/processor"
)

func main() {
	cfg := config.Load()

	p, err := processor.New(cfg)
	if err != nil {
		log.Fatalf("Failed to create processor: %v", err)
	}
	defer p.Close()

	log.Println("Transcoder started")
	p.Start()
}
