FROM node:24-alpine
WORKDIR /app
COPY package.json server.js replay.js index.html ./
COPY songs ./songs
ENV PORT=8080 MOTH_DATA=/data
EXPOSE 8080
CMD ["node", "server.js"]
