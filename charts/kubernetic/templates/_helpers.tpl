{{- define "kubernetic.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/* Short enough for the longest suffix (-sessions, -metrics) to fit in 63. */}}
{{- define "kubernetic.fullname" -}}
{{- $name := include "kubernetic.name" . }}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 53 | trimSuffix "-" }}
{{- else if contains $name .Release.Name }}
{{- .Release.Name | trunc 53 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 53 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/* Its cluster-scoped objects: two releases may share a name across namespaces. */}}
{{- define "kubernetic.clusterName" -}}
{{- printf "%s-%s" .Release.Namespace (include "kubernetic.fullname" .) }}
{{- end }}

{{- define "kubernetic.selectorLabels" -}}
app.kubernetes.io/name: {{ include "kubernetic.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "kubernetic.labels" -}}
{{ include "kubernetic.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "kubernetic.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end }}

{{/* The port of a host:port. */}}
{{- define "kubernetic.port" -}}
{{- regexFind "[0-9]+$" . | required (printf "%q in config is not host:port" .) }}
{{- end }}

{{/* The host browsers reach the portal at: publicURL's, without its port. */}}
{{- define "kubernetic.host" -}}
{{- (urlParse .Values.config.auth.oidc.publicURL).hostname }}
{{- end }}

{{/* The Secret with the OAuth client's secret: yours, or the chart's. */}}
{{- define "kubernetic.clientSecretName" -}}
{{- .Values.clientSecret.existingSecret | default (printf "%s-client-secret" (include "kubernetic.fullname" .)) }}
{{- end }}

{{/* The Secret with the session key: yours, or the chart's; empty without a key. */}}
{{- define "kubernetic.sessionKeyName" -}}
{{- if .Values.sessionKey.existingSecret }}
{{- .Values.sessionKey.existingSecret }}
{{- else if .Values.sessionKey.value }}
{{- printf "%s-session-key" (include "kubernetic.fullname" .) }}
{{- end }}
{{- end }}

{{/* The Secret sessions are kept in; empty when they are in memory. */}}
{{- define "kubernetic.sessionsSecret" -}}
{{- $named := dig "auth" "oidc" "sessionStore" "secret" "" .Values.config }}
{{- if include "kubernetic.sessionKeyName" . }}
{{- $named | default (printf "%s-sessions" (include "kubernetic.fullname" .)) }}
{{- else if $named }}
{{- fail "config.auth.oidc.sessionStore needs a key to seal sessions with: set sessionKey" }}
{{- end }}
{{- end }}

{{/* application.yaml: config, plus where sessions are kept. */}}
{{- define "kubernetic.config" -}}
{{- $config := deepCopy .Values.config }}
{{- with include "kubernetic.sessionsSecret" . }}
{{- $_ := set $config.auth.oidc "sessionStore" (dict "secret" .) }}
{{- end }}
{{- toYaml $config }}
{{- end }}

{{- define "kubernetic.podSecurityContext" -}}
runAsNonRoot: true
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{- define "kubernetic.securityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: [ALL]
{{- end }}
