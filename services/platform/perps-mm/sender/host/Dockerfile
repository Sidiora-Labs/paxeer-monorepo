FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3t64 libgcc-s1 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/mm
COPY payload.tar start.sh ./
RUN tar -xf payload.tar && chmod 755 start.sh pilot && mkdir -m 0700 data && chown 10001:10001 data
USER 10001:10001
VOLUME ["/opt/mm/data"]
ENTRYPOINT ["/opt/mm/start.sh"]
