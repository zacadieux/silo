FROM node:22-bookworm-slim

# ffmpeg for probing and transcoding; mesa VA drivers enable optional AMD/Intel hardware encoding (h264_vaapi).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg mesa-va-drivers tini ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    SILO_PORT=8096 \
    SILO_DATA_DIR=/config \
    SILO_MEDIA_ROOT=/media \
    SILO_IN_DOCKER=1

RUN mkdir -p /config /media && chown -R node:node /config
VOLUME ["/config"]
EXPOSE 8096

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.SILO_PORT||8096)+'/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
