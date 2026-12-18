FROM node:24-alpine
WORKDIR /app
RUN npm install --global pnpm@11.0.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build
RUN chown -R node:node /app/.next
USER node
CMD ["pnpm", "start"]
