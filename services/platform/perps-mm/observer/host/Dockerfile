FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/mm
COPY payload.tar start.sh ./
RUN tar -xf payload.tar && chmod 755 start.sh observer complete && mkdir data && chown 10001:10001 data
USER 10001:10001
ENTRYPOINT ["/opt/mm/start.sh"]
