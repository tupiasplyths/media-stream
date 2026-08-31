FROM golang:1.21-alpine AS builder

WORKDIR /app

COPY apps/transcoder/go.mod apps/transcoder/go.sum ./
RUN go mod download

COPY apps/transcoder .
RUN go build -o transcoder ./cmd/main.go

FROM alpine:latest

WORKDIR /app

RUN apk --no-cache add ffmpeg ca-certificates

COPY --from=builder /app/transcoder .

CMD ["./transcoder"]
