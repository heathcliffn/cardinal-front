# Panel image: one static binary (~1 MB) on an empty base, about 3 MB of RAM at runtime.
# Built by GitHub Actions (.github/workflows/image.yml) and pulled by Coolify, so nothing
# is compiled on the Coolify server.
FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY web ./web
RUN cargo build --release --locked

FROM scratch
COPY --from=build /src/target/release/cardinal-front /cardinal-front
ENV FRONT_BIND=0.0.0.0:8081
EXPOSE 8081
USER 65534:65534
ENTRYPOINT ["/cardinal-front"]
