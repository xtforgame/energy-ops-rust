FROM local/energy-ops:20261202-r3-csv
USER root
COPY energy-ops /app/energy-ops
COPY web/ /app/web/
RUN chmod 755 /app/energy-ops
USER app
