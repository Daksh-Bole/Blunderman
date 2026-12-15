FROM python:3.13-slim-bookworm

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY blunderman_vision ./blunderman_vision
COPY models ./models

EXPOSE 8000
CMD ["uvicorn", "blunderman_vision.api:app", "--host", "0.0.0.0", "--port", "8000"]
