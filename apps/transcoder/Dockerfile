FROM golang:1.21-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -o transcoder ./cmd/main.go

FROM alpine:latest

WORKDIR /app

RUN apk --no-cache add ffmpeg

COPY --from=builder /app/transcoder .

CMD ["./transcoder"]
