proxy_http_version 1.1;
proxy_set_header Host $host;
# $remote_addr is the real client after real_ip; overwrite (never append) so clients cannot spoof it.
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Forwarded-Proto $fwd_proto;
proxy_set_header Connection "";
