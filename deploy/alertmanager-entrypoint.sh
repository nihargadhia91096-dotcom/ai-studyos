#!/bin/sh
CONFIG_TEMPLATE=/etc/alertmanager/alertmanager.yml.template
CONFIG_OUTPUT=/tmp/alertmanager.yml

cp "$CONFIG_TEMPLATE" "$CONFIG_OUTPUT"

if [ -n "${SLACK_WEBHOOK_URL:-}" ]; then
  case "$SLACK_WEBHOOK_URL" in
    https://hooks.slack.com/*)
      ;;
    *)
      echo "SLACK_WEBHOOK_URL must be a Slack incoming webhook URL." >&2
      exit 1
      ;;
  esac

  cat > "$CONFIG_OUTPUT" <<EOF
global:
  resolve_timeout: 5m

route:
  receiver: "slack-default"
  group_by: ["alertname", "severity"]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
  routes:
    - receiver: "slack-critical"
      matchers:
        - severity="critical"
    - receiver: "slack-warning"
      matchers:
        - severity="warning"

receivers:
  - name: "slack-default"
    slack_configs:
      - api_url: "$SLACK_WEBHOOK_URL"
        send_resolved: true
        title: 'AI StudyOS alert: {{ .CommonLabels.alertname }}'
        text: '{{ range .Alerts }}{{ .Annotations.summary }}\n{{ .Annotations.description }}\n{{ end }}'
  - name: "slack-critical"
    slack_configs:
      - api_url: "$SLACK_WEBHOOK_URL"
        send_resolved: true
        title: '[CRITICAL] AI StudyOS: {{ .CommonLabels.alertname }}'
        text: '{{ range .Alerts }}{{ .Annotations.summary }}\n{{ .Annotations.description }}\n{{ end }}'
  - name: "slack-warning"
    slack_configs:
      - api_url: "$SLACK_WEBHOOK_URL"
        send_resolved: true
        title: '[WARNING] AI StudyOS: {{ .CommonLabels.alertname }}'
        text: '{{ range .Alerts }}{{ .Annotations.summary }}\n{{ .Annotations.description }}\n{{ end }}'
EOF
fi

exec /bin/alertmanager \
  --config.file="$CONFIG_OUTPUT" \
  --storage.path=/alertmanager
