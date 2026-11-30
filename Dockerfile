FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV SAATHIVOICE_AUTO_DOWNLOAD=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libgomp1 \
    build-essential \
    cmake \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/requirements.txt
RUN CMAKE_ARGS="-DGGML_NATIVE=ON" pip install --no-cache-dir --no-binary llama-cpp-python -r requirements.txt

# Download open-source STT, TTS, and Qwen2.5-1.5B-Instruct models into a cached layer
COPY setup_models.py /app/setup_models.py
RUN python setup_models.py

# Install optional cloud SDK dependencies after heavy model cache layer
COPY requirements-cloud.txt /app/requirements-cloud.txt
RUN pip install --no-cache-dir -r requirements-cloud.txt

ENV TZ=Asia/Kolkata
COPY . /app

EXPOSE 3000

CMD ["python", "server.py"]
