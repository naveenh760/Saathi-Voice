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

COPY backend/requirements.txt /app/backend/requirements.txt
RUN CMAKE_ARGS="-DGGML_NATIVE=ON" pip install --no-cache-dir --timeout 120 --retries 5 --no-binary llama-cpp-python -r /app/backend/requirements.txt

COPY backend/requirements-cloud.txt /app/backend/requirements-cloud.txt
RUN pip install --no-cache-dir --timeout 120 --retries 5 -r /app/backend/requirements-cloud.txt

# Optional build-time preload (0 by default so container starts fast in Cloud-first mode;
# local models can be downloaded anytime from Caretaker Hub -> Settings -> Download Now).
ARG PRELOAD_LOCAL_MODELS=0
COPY backend/setup_models.py /app/backend/setup_models.py
RUN if [ "$PRELOAD_LOCAL_MODELS" = "1" ]; then SAATHIVOICE_MODELS_DIR=/app/models python /app/backend/setup_models.py; fi

ENV TZ=Asia/Kolkata
ENV SAATHIVOICE_AUTO_DOWNLOAD=0
ENV SAATHIVOICE_MODELS_DIR=/app/models
ENV SAATHIVOICE_FRONTEND_DIR=/app/frontend

COPY backend/ /app/backend/
COPY frontend/ /app/frontend/

EXPOSE 3000

CMD ["python", "backend/server.py"]
