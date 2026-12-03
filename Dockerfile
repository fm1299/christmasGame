# Alternativa a systemd: ejecutar en contenedor (Docker, OCI Container Instances, Render, Fly.io…)
#   docker build -t adivina .
#   docker run -d --name adivina -p 3000:3000 -e ADMIN_PASSWORD=tu_clave -v adivina-data:/data adivina
FROM node:24-slim

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

COPY server.js questions.js ./
COPY public ./public

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/public').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
