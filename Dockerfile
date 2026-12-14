# syntax=docker/dockerfile:1
FROM mcr.microsoft.com/dotnet/sdk:8.0-alpine@sha256:4f4992f8f302150e4adb5e78c324731e968493a30c0638985ba29cb42a858cd6 AS build
WORKDIR /src
COPY Rotationator/Rotationator.csproj Rotationator/
RUN dotnet restore Rotationator/Rotationator.csproj
COPY Rotationator Rotationator
RUN dotnet publish Rotationator/Rotationator.csproj -c Release -o /out /p:UseAppHost=false

FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS deps
WORKDIR /uploader
COPY uploader/package.json uploader/package-lock.json ./
RUN npm ci --omit=dev

FROM mcr.microsoft.com/dotnet/runtime:8.0-alpine@sha256:a088dd404d4b1c7f7cad246d665eccfd5c05780a99a237a8643063d72dca2b0f AS final
RUN apk add --no-cache nodejs
ENV DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
WORKDIR /app
COPY --from=build /out /app/rotationator
COPY --from=deps /uploader/node_modules /app/uploader/node_modules
COPY uploader/rotate.mjs uploader/festival.mjs uploader/textures.mjs uploader/server.mjs uploader/package.json /app/uploader/
RUN mkdir /data && chown 1000:1000 /data
VOLUME /data
USER 1000:1000
CMD ["node", "/app/uploader/rotate.mjs"]
