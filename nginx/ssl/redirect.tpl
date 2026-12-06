# Ativado por scripts/enable-https.sh: redireciona todo HTTP para HTTPS (exceto o desafio ACME).
return 301 https://$host$request_uri;
