# Обновление ExcaliDash

## Выпуск образов в форке zefercka/ExcaliDash

Откройте [Actions → CI](https://github.com/zefercka/ExcaliDash/actions/workflows/test.yml), нажмите **Run workflow**, выберите **performance/tutoring-optimization** и запустите сборку. Изменения приложения в этой ветке также запускают выпуск при push. Для ручного запуска из терминала используйте команду

```bash
gh workflow run test.yml -R zefercka/ExcaliDash --ref performance/tutoring-optimization
```

Дождитесь успешного **Publish verified pair to GHCR**. Скопируйте тег `tutor-…` из Summary. Пара для linux/amd64 и linux/arm64 привязана к коммиту и запуску. Промежуточные теги `ci-…` предназначены только для сборки. Workflow использует встроенный токен GitHub Actions, не получает доступ к VPS и не меняет исходный репозиторий.

## Обновление существующего сервера через GHCR

Если оба пакета публичные, авторизация не нужна. Для приватных пакетов войдите на сервере в GHCR под пользователем с доступом к обоим пакетам через `docker login ghcr.io -u zefercka`. В приглашение пароля вставьте персональный токен GitHub classic с `read:packages`. Используйте того же системного пользователя, который запускает Compose.

Сохраните предыдущие имена образов и сделайте резервную копию данных. Оставьте существующие Compose-проект, каталог, тома, секреты, настройки входа, порт и Caddy. В текущем Compose замените только два поля `image` у соответствующих сервисов. Фрагмент ниже нельзя использовать вместо полного файла.

```yaml
services:
  backend:
    image: ghcr.io/zefercka/excalidash-backend:${EXCALIDASH_TAG:?missing tag}
  frontend:
    image: ghcr.io/zefercka/excalidash-frontend:${EXCALIDASH_TAG:?missing tag}
```

В существующем `.env` задайте `EXCALIDASH_TAG` равным полному тегу из Summary. При следующих обновлениях меняйте только эту переменную. Если удобнее оставить основной файл без изменений, используйте [compose.ghcr.yml](compose.ghcr.yml) как последний дополнительный файл `-f` во всех командах Compose.

В каталоге рабочей установки выполните команды со своими обычными параметрами проекта, включая `-f`, `-p` и `--env-file`, если они применялись раньше. Убедитесь, что `ps` показывает текущие контейнеры, а `config --images` выводит оба новых образа с одинаковым тегом.

```bash
docker compose ps
docker compose config --images
docker compose pull backend frontend &&
  docker compose up -d --no-build --pull never --wait --wait-timeout 420 backend frontend
curl -fsS http://127.0.0.1:6767/api/health
```

При пересоздании контейнеров соединения прервутся. После запуска проверьте вход и открытие существующей доски. Для отката верните прежний тег или исходные строки `image` и повторите обновление. При переходе между версиями с несовместимыми миграциями потребуется также восстановление резервной копии. Команда `down -v` удаляет тома, на рабочем сервере её не используйте.

## Альтернатива для переноса архивом

Форк основан на 0.7.1, коммит 1d636d7. По запросу образы имеют тег `tutor-0.7.0-1`. Это локальная сборка, а не оригинальный релиз 0.7.0. Перед переносом с 0.7.0 проверьте совместимость на стенде. Схема БД в этом патче не менялась.

## Сборка вне VPS

На машине с Docker, Bash и gzip из корня проекта выполните `bash build.sh`. Перенесите архив из `artifacts/`, два файла Compose и три эксплуатационных скрипта в каталог установки. Не переносите рабочие секреты на сборочную машину. На VPS выполните `docker load -i artifacts/tutor-0.7.0-1.tar.gz` (путь к архиву можно изменить). Сверьте архитектуру linux/amd64 и наличие обоих тегов через `docker image ls`.

## Изолированный тест

Подготовьте отдельный файл секретов один раз. Не используйте рабочий .env. Тестовые данные сохраняются в собственном томе проекта excalidash-tutor-test.

```bash
umask 077
if [ ! -e .env.tutor-test ]; then
  (set -C
   printf 'TEST_JWT_SECRET=%s\nTEST_CSRF_SECRET=%s\n' "$(openssl rand -hex 48)" "$(openssl rand -hex 48)" > .env.tutor-test)
fi
docker compose --env-file .env.tutor-test -f docker-compose.test.yml up -d --wait --wait-timeout 420 --pull never
```

Откройте http://127.0.0.1:6768 на машине стенда. Для VPS используйте туннель `ssh -L 6768:127.0.0.1:6768 user@host`. Создайте тестовые аккаунты. Импортируйте синтетическую доску из PERFORMANCE.md. Проверьте два одновременных штриха, картинки, историю, отзыв доступа, перезагрузку и сохранность после перезапуска backend. Остановка стенда выполняется командой `docker compose --env-file .env.tutor-test -f docker-compose.test.yml stop`.

## Рабочий сервер

Скрипты рассчитаны на Bash, Docker Compose v2, Python 3, GNU tar и локальную SQLite в именованном томе /app/prisma. Они не рассчитаны на bind mounts, S3, иной путь БД или внешние службы записи. Перед обновлением сохраните отдельно текущие Compose, .env, конфигурацию Caddy и секреты с ограниченным доступом. Не меняйте JWT_SECRET, CSRF_SECRET и API_KEY_HASH_PEPPER. Проверьте, что в .env только настройки приложения. Новый backend читает этот файл. Сохраните прежнее имя проекта Compose. Выполняйте команды в исходном каталоге установки во время окна обслуживания после закрытия редакторов.

```bash
export OLD_COMPOSE=./docker-compose.prod.yml # укажите реальный файл
export COMPOSE_PROJECT_NAME=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$(docker compose -f "$OLD_COMPOSE" ps -q backend)")
export TUTOR_DATA_VOLUME=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/prisma"}}{{.Name}}{{end}}{{end}}' "$(docker compose -f "$OLD_COMPOSE" ps -q backend)")
docker compose -f docker-compose.tutor.yml config -q
bash deploy.sh
docker compose -f docker-compose.tutor.yml ps
curl -fsS http://127.0.0.1:6767/api/health
```

Скрипт сохраняет локальные теги прежних образов, останавливает frontend и backend, архивирует весь том с SQLite и сопутствующими WAL/SHM при отсутствии писателей. Архив и контрольная сумма попадают в backups/. Проверьте сумму через `sha256sum -c backups/ИМЯ.tar.sha256`, скопируйте архив в защищённое место. Архив содержит приватные данные. После запуска проверьте авторизацию, доски, изображения, историю, коллекции и права перед возобновлением занятий. Caddy остаётся на 127.0.0.1:6767.

## Откат

С теми же переменными окружения выполните `bash rollback.sh`. Скрипт запускает сохранённые образы pre-tutor с исходным Compose и текущим томом. Если требуется откат данных, остановите оба сервиса, сохраните текущее состояние отдельно, проверьте контрольную сумму и распакуйте архив в **новый пустой** том. Подключите этот том к прежнему Compose через override с external и name. Проверьте целостность SQLite и историю до открытия доступа. Восстановление старого архива исключает более новые правки. Исходный том и файлы WAL/SHM не удаляйте.
