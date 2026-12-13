ARG ZONOS_IMAGE=tomori-zonos3-mini:cpu
FROM ${ZONOS_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
COPY reference_helper.py /opt/zonos-reference/helper.py
ENTRYPOINT ["python3", "/opt/zonos-reference/helper.py", "--host", "0.0.0.0", "--encoder-dir", "/encoder"]
