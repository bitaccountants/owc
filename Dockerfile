# syntax = docker/dockerfile:1.4

# Stage 1: Dependencies Installation
FROM node:22-alpine AS deps
WORKDIR /app
# Prisma's query engine needs OpenSSL
RUN apk add --no-cache openssl


# Copy manifests and schema
COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./
COPY prisma ./prisma/

# Install deps and run `prisma generate` via postinstall
RUN \
    if [ -f yarn.lock ]; then \
    yarn install --frozen-lockfile; \
    elif [ -f pnpm-lock.yaml ]; then \
    pnpm install --frozen-lockfile; \
    else \
    npm install; \
    fi

# Stage 2: Build Application
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 3: Production Runner (Standalone)
FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV NEXT_OUTPUT_MODE=standalone

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

EXPOSE 4001
CMD ["node", "server.js"]
