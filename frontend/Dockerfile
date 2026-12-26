FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN --mount=type=cache,target=/app/.next/cache npm run build

FROM nginx:1.27-alpine
COPY --from=build /app/out /usr/share/nginx/html
