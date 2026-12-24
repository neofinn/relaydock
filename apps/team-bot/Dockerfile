# Team bot packaged with RelayDock: one private MyOps team per RelayDock user.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

# ffmpeg and fonts let the Video Producer render MP4s.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml README.md ./
COPY salesbot ./salesbot
RUN pip install --no-cache-dir .

RUN useradd --create-home salesbot && mkdir -p /data && chown salesbot /data
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh
ENV SALESBOT_DATA_DIR=/data SALESBOT_WEB_HOST=0.0.0.0 SALESBOT_WEB_PORT=8000
VOLUME ["/data"]
EXPOSE 8000

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["python", "-m", "salesbot", "relaydock"]
