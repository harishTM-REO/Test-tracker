FROM node:20-bookworm-slim

# Install system dependencies for both Puppeteer and Playwright
RUN apt-get update && apt-get install -y \
    chromium \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libxshmfence1 \
    libglu1-mesa \
    procps \
    tini \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

# Puppeteer configuration (fallback)
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

# Playwright configuration
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0
ENV NODE_ENV=production

# Build context = adobe-target-1.0-worker
WORKDIR /app/backend/adobe-target-1.0-worker

# Copy package files for install
COPY package*.json ./

# Install npm dependencies
RUN npm install --omit=dev --ignore-scripts

# Install Playwright browsers (Chromium only to save space)
RUN npx playwright install --with-deps chromium

# Copy the rest of worker source
COPY . .

# Run under tini so exited Chromium helper processes are reaped. Without an init process,
# node is PID 1 and never reaps them: they pile up as zombies until the container hits its
# process/thread limit and Chromium can't start ("pthread_create: Resource temporarily
# unavailable"). NOTE: a Railway start command replaces ENTRYPOINT, so the service's start
# command must also begin with "/usr/bin/tini -s --".
ENTRYPOINT ["/usr/bin/tini", "-s", "--"]

# Start worker
CMD ["npm", "start"]
