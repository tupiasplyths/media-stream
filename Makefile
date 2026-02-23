.PHONY: dev build migrate clean logs

dev:
	docker-compose -f infrastructure/docker-compose.yml up -d
	cd apps/api && npm run dev &
	cd apps/web && npm run dev &
	cd apps/transcoder && go run cmd/main.go

build:
	docker-compose -f infrastructure/docker-compose.yml build

migrate:
	cd packages/database && npx prisma migrate dev

clean:
	docker-compose -f infrastructure/docker-compose.yml down -v
	rm -rf node_modules apps/*/node_modules packages/*/node_modules

logs:
	docker-compose -f infrastructure/docker-compose.yml logs -f
