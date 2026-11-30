FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libgomp1 \
    build-essential \
    cmake \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN CMAKE_ARGS="-DGGML_NATIVE=ON" pip install --no-cache-dir --timeout 120 --retries 5 --no-binary llama-cpp-python -r requirements.txt

COPY requirements-cloud.txt /app/requirements-cloud.txt
RUN pip install --no-cache-dir --timeout 120 --retries 5 -r requirements-cloud.txt

ARG PRELOAD_LOCAL_MODELS=0
COPY setup_models.py /app/setup_models.py
RUN if [ "$PRELOAD_LOCAL_MODELS" = "1" ]; then python setup_models.py; fi

ENV TZ=Asia/Kolkata
ENV SAATHIVOICE_AUTO_DOWNLOAD=0
ENV SAATHIVOICE_SERVE_FRONTEND=0
ENV SAATHIVOICE_MODELS_DIR=/app/models
ENV SAATHIVOICE_CORS_ORIGINS=*

COPY . /app

EXPOSE 3000

CMD ["python", "server.py"]
