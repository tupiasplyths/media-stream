package ffmpeg

import (
	"fmt"
	"os/exec"
	"path/filepath"
)

type FFmpeg struct {
	binPath string
}

func New(binPath string) *FFmpeg {
	return &FFmpeg{binPath: binPath}
}

func (f *FFmpeg) Transcode(input, output string, quality string, bitrate int, resolution string) error {
	args := []string{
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

	cmd := exec.Command(f.binPath, args...)
	outputBytes, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("ffmpeg error: %w, output: %s", err, string(outputBytes))
	}
	return nil
}

func (f *FFmpeg) GenerateThumbnail(input, output string, timestamp float64) error {
	args := []string{
		"-i", input,
		"-ss", fmt.Sprintf("%.2f", timestamp),
		"-vframes", "1",
		"-q:v", "2",
		output,
	}

	cmd := exec.Command(f.binPath, args...)
	outputBytes, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("ffmpeg error: %w, output: %s", err, string(outputBytes))
	}
	return nil
}

func (f *FFmpeg) GetDuration(input string) (float64, error) {
	args := []string{
		"-i", input,
		"-f", "null",
		"-",
	}

	cmd := exec.Command(f.binPath, args...)
	outputBytes, err := cmd.CombinedOutput()
	if err != nil {
		return 0, fmt.Errorf("ffprobe error: %w", err)
	}

	var duration float64
	_, err = fmt.Sscanf(string(outputBytes), "Duration: %f", &duration)
	if err != nil {
		return 0, fmt.Errorf("failed to parse duration: %w", err)
	}

	return duration, nil
}
