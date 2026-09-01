package ffmpeg

import (
	"context"
	"fmt"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

type FFmpeg struct {
	binPath   string
	probePath string
}

func New(binPath string) *FFmpeg {
	// derive ffprobe from the ffmpeg path (/usr/local/bin/ffmpeg -> /usr/local/bin/ffprobe)
	probePath := "ffprobe"
	if binPath != "" && strings.HasSuffix(binPath, "ffmpeg") {
		probePath = strings.TrimSuffix(binPath, "ffmpeg") + "ffprobe"
	}
	return &FFmpeg{binPath: binPath, probePath: probePath}
}

func (f *FFmpeg) Transcode(ctx context.Context, input, output string, bitrate int, resolution string) error {
	args := []string{
		"-y",
		"-i", input,
		"-c:v", "libx264",
		"-b:v", fmt.Sprintf("%dk", bitrate),
		"-s", resolution,
		"-c:a", "aac",
		"-b:a", "128k",
		"-hls_time", "10",
		"-hls_playlist_type", "vod",
		"-hls_segment_filename", filepath.Join(filepath.Dir(output), "seg_%03d.ts"),
		output,
	}

	return run(ctx, f.binPath, args...)
}

func (f *FFmpeg) GenerateThumbnail(ctx context.Context, input, output string, timestamp float64) error {
	args := []string{
		"-y",
		"-ss", fmt.Sprintf("%.2f", timestamp),
		"-i", input,
		"-vframes", "1",
		"-q:v", "2",
		output,
	}

	return run(ctx, f.binPath, args...)
}

func (f *FFmpeg) GetDuration(ctx context.Context, input string) (float64, error) {
	args := []string{
		"-v", "error",
		"-show_entries", "format=duration",
		"-of", "default=noprint_wrappers=1:nokey=1",
		input,
	}

	outputBytes, err := runCombinedOutput(ctx, f.probePath, args...)
	if err != nil {
		return 0, fmt.Errorf("ffprobe error: %w", err)
	}

	trimmed := strings.TrimSpace(outputBytes)
	duration, err := strconv.ParseFloat(trimmed, 64)
	if err != nil {
		return 0, fmt.Errorf("failed to parse duration %q: %w", trimmed, err)
	}

	return duration, nil
}

// run executes a binary, distinguishing cancellation from real failures.
func run(ctx context.Context, bin string, args ...string) error {
	_, err := runCombinedOutput(ctx, bin, args...)
	return err
}

func runCombinedOutput(ctx context.Context, bin string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, bin, args...)
	outputBytes, err := cmd.CombinedOutput()
	if err != nil {
		if ctx.Err() != nil {
			return "", fmt.Errorf("%s cancelled: %w", filepath.Base(bin), ctx.Err())
		}
		return "", fmt.Errorf("%w, output: %s", err, string(outputBytes))
	}
	return string(outputBytes), nil
}
