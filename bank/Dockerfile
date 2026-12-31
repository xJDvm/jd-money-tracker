# Navegador aislado para la banca en línea: Chromium + pantalla virtual visible por noVNC.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium xvfb x11vnc novnc websockify fluxbox fonts-liberation fonts-noto-color-emoji ca-certificates tzdata xprintidle \
    && rm -rf /var/lib/apt/lists/*
COPY policies/ /etc/chromium/policies/managed/
WORKDIR /app
RUN npm init -y >/dev/null && npm install --omit=dev --no-audit --no-fund playwright-core@1.56.1
COPY entrypoint.sh map.mjs redact.mjs mercantil.mjs read.mjs account.mjs session.mjs idle.mjs \
     match.mjs tpago.mjs agent-core.mjs agent.mjs ./
RUN chmod 755 entrypoint.sh && mkdir -p /profile /data && chown node:node /profile /data
USER node
CMD ["/app/entrypoint.sh"]
