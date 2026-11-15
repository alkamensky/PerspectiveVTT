# Разработка и релизы

## Обычное изменение

1. Обнови `main`: `git switch main`, затем `git pull --ff-only`.
2. Создай короткую ветку: `git switch -c feat/название` (также `fix/`, `docs/`, `chore/`). Один PR — одна законченная задача.
3. Измени код и относящуюся к задаче документацию.
4. Для разработки нужен Node.js 24. Из каталога `app/` выполни `npm ci`, `npm run check`, `npm test`. Для изменений настольного приложения и релиза также `npm run desktop:dist` и проверку собранного приложения `npm run desktop:smoke` с `DESKTOP_EXECUTABLE`.
5. Проверь `git diff`, закоммить только относящиеся к задаче файлы и отправь ветку: `git push -u origin HEAD`.
6. Открой PR в `main`: `gh pr create`. Опиши проблему, результат, проверки и ограничения. Дождись зелёного CI и проверь diff. В одиночном проекте не требуется блокирующее одобрение второго человека.
7. Объедини через `gh pr merge --squash --delete-branch`, затем обнови локальный `main`.

Непосредственные push в `main` допустимы только для первоначального технического bootstrap. После него работа идёт через PR. Защита приватной ветки зависит от плана GitHub; если сервер её не поддерживает, этот порядок остаётся обязательным соглашением.

## Версии и релизы

Текущая alpha: `0.1.0-alpha`, тег `v0.1.0-alpha`. Версия согласована в `package.json`, корневой записи `package-lock.json`, документации и настройке пути сборки. Следующая исправляющая alpha может быть `0.1.1-alpha`; новая функциональная — `0.2.0-alpha`.

Релиз создаётся из проверенного коммита `main` после merge PR. Собери Windows x64 установщик и выполни smoke-проверку именно собранного EXE. Отправь аннотированный тег и создай GitHub Release с флагом `--prerelease --verify-tag`. Приложи установщик и SHA-256, перечисли возможности и известные ограничения. Alpha отмечается как prerelease, даже когда это актуальная версия проекта. Не заменяй бинарники уже опубликованного тега; исправление получает новый тег.

Официальные рекомендации: [GitHub flow](https://docs.github.com/en/get-started/using-github/github-flow), [практики репозиториев](https://docs.github.com/en/repositories/creating-and-managing-repositories/best-practices-for-repositories), [управление релизами](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
