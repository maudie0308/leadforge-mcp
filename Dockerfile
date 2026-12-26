FROM apify/actor-node:20 AS build
USER root
WORKDIR /opt/leadforge
COPY package*.json tsconfig.json ./
RUN npm ci --include=dev --no-audit
COPY src ./src
RUN npm run build

FROM apify/actor-node:20
USER root
WORKDIR /opt/leadforge
RUN mkdir -p /opt/leadforge/.actor && chown -R 1000:1000 /opt/leadforge
USER 1000:1000
ENV HOME=/opt/leadforge
COPY --chown=1000:1000 package*.json ./
RUN npm ci --omit=dev --no-audit && npm cache clean --force
COPY --from=build --chown=1000:1000 /opt/leadforge/dist ./dist
COPY --chown=1000:1000 .actor/openapi.json ./.actor/openapi.json
CMD ["npm", "start"]
