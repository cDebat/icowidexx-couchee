# Image du portail (contexte de construction = racine du dépôt : voir deploy/docker-compose.yml)
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app
RUN pip install --no-cache-dir openpyxl
COPY dbx.py maj_eleveurs.py ./
COPY portail/ ./portail/
ENV HOST=0.0.0.0 PORT=8780
EXPOSE 8780
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD python3 -c "import urllib.request,sys;sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8780/ping',timeout=3).read()==b'portail-ok' else 1)"
CMD ["python3", "portail/serveur.py"]
