FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html style.css app.js config.js /usr/share/nginx/html/
COPY docker-entrypoint.sh /docker-entrypoint.d/40-bolprep-config.sh
RUN chmod +x /docker-entrypoint.d/40-bolprep-config.sh
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
