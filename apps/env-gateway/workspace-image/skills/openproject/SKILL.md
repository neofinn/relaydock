---
name: openproject
description: OpenProject, open-source project management (an Asana/Jira alternative, GPLv3) with tasks, kanban boards, Gantt charts, time tracking and wikis. Use to set it up on the user's server or to create and update work packages through its API.
---
# OpenProject: projects, boards and Gantt charts

- Repo: https://github.com/opf/openproject (GPL-3.0). Docs: https://www.openproject.org/docs/
- Replaces Asana/Jira/Monday: work packages (tasks, bugs, features), kanban boards, Gantt timelines, roadmaps,
  time and cost tracking, meetings, wikis, team permissions.

## Install it on the user's server (the server technician does this)
A server app (about 4 GB of RAM). Tell the user to ask the technician: "Install OpenProject, follow its skill".

The technician, from the Docker guide (https://www.openproject.org/docs/installation-and-operations/installation/docker/):
use the all-in-one image with persistent volumes, with the current major version tag from
https://hub.docker.com/r/openproject/openproject:
```sh
docker run -d --name openproject --restart unless-stopped -p 127.0.0.1:8080:80 \
  -e OPENPROJECT_SECRET_KEY_BASE="$(openssl rand -hex 64)" \
  -e OPENPROJECT_HOST__NAME=<subdomain> -e OPENPROJECT_HTTPS=true -e OPENPROJECT_DEFAULT__LANGUAGE=en \
  -v openproject_pgdata:/var/openproject/pgdata -v openproject_assets:/var/openproject/assets \
  openproject/openproject:<major>
```
Publish it on its subdomain with HTTPS through the reverse proxy. First login is admin / admin, which must be
changed at once.

## Use it from RelayDock
In OpenProject: My account → Access tokens → API. Save it in RelayDock's Connections as an API with basic auth,
user `apikey` and the token as password. API v3 (https://www.openproject.org/docs/api/):
- Projects: `GET /api/v3/projects`
- Tasks of a project: `GET /api/v3/projects/<id>/work_packages`
- Create a task: `POST /api/v3/projects/<id>/work_packages` with `{"subject": "...", "_links": {"type": {"href": "/api/v3/types/1"}}}`
- Update: `PATCH /api/v3/work_packages/<id>` with the `lockVersion` from the last GET.
