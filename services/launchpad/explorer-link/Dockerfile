FROM golang:1.27 AS build
WORKDIR /src
COPY sdk/launchpad/shared/go.mod sdk/launchpad/shared/
COPY sdk/launchpad/shared/interfaces/v2/types.gen.go sdk/launchpad/shared/interfaces/v2/validators.gen.go sdk/launchpad/shared/interfaces/v2/
COPY services/launchpad/metadata/go.mod services/launchpad/metadata/
COPY services/launchpad/metadata/pkg/types/types.go services/launchpad/metadata/pkg/types/
WORKDIR /src/services/launchpad/explorer-link
COPY services/launchpad/explorer-link/go.mod services/launchpad/explorer-link/go.sum ./
COPY services/launchpad/explorer-link/api.go services/launchpad/explorer-link/main.go services/launchpad/explorer-link/store.go ./
RUN CGO_ENABLED=0 go build -mod=readonly -trimpath -o /explorer-link .

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /explorer-link /explorer-link
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/explorer-link"]
