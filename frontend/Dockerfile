# --- Base Stage ---
FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./
RUN npm install

# --- Development Stage ---
FROM base AS development
ENV NODE_ENV=development
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]

# --- Production Stage ---
FROM base AS production
ENV NODE_ENV=production

# Need args for Next.js build
ARG BACKEND_URL=http://backend:8000
ARG BOT_API_INTERNAL_URL=http://langgraph:8001

# NEXT_PUBLIC_* vars MUST be available at build time — they get inlined into the JS bundle
ARG NEXT_PUBLIC_API_URL=https://frostyagent.com/api
ARG NEXT_PUBLIC_BOT_URL=https://frostyagent.com/bot-api
ARG NEXT_PUBLIC_WS_URL=wss://frostyagent.com/bot-api
ARG NEXT_PUBLIC_FROSTY_API_URL=https://frostyagent.com/bot-api
ARG NEXT_PUBLIC_FROSTY_WS_URL=wss://frostyagent.com/bot-api

ENV BACKEND_URL=$BACKEND_URL
ENV BOT_API_INTERNAL_URL=$BOT_API_INTERNAL_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_BOT_URL=$NEXT_PUBLIC_BOT_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_FROSTY_API_URL=$NEXT_PUBLIC_FROSTY_API_URL
ENV NEXT_PUBLIC_FROSTY_WS_URL=$NEXT_PUBLIC_FROSTY_WS_URL

COPY . .
RUN npm run build

USER node
EXPOSE 3000
CMD ["npm", "start"]
