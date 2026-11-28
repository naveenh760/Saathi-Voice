FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV SAATHIVOICE_AUTO_DOWNLOAD=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Download open-source STT & TTS models into a cached layer by default
COPY setup_models.py /app/setup_models.py
RUN python setup_models.py

COPY . /app

EXPOSE 3000

CMD ["python", "server.py"]
