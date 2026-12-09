const db = require('../../../../postgres.js');
const autorest = require('../../../../autorest/autorest.js');
const bodyParser = require('body-parser');
const locale = require('../../../../locale.js');

const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtTime = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

const parseDtm = (req) => {
    const date = new Date();
    if (req.query.dtm) {
        const parsed = new Date(req.query.dtm);
        if (isNaN(parsed.getTime())) {
            const e = new Error("Неверный формат query-параметра dtm");
            e.status = 400; throw e;
        }
        date.setTime(parsed.getTime());
    }
    return date;
};

const toInt = (val, name) => {
    if (val === "" || val === null || val === undefined) return null;
    const n = Number(val);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
        const e = new Error(`Invalid integer for "${name}": ${val}`);
        e.status = 400; throw e;
    }
    return n;
};

const toNum = (val, name) => {
    if (val === "" || val === null || val === undefined) return null;
    const n = Number(val);
    if (!Number.isFinite(n)) {
        const e = new Error(`Invalid number for "${name}": ${val}`);
        e.status = 400; throw e;
    }
    return n;
};

module.exports = function (app) {

    app.get("/elrtr/dosage/list/:dbeg/:dend", async (req, res) => {
        try {
            const query = `
                select d.id as id, d.dat as dat, d.tm as tm, rn.nam as rcp, d.kvo_tot as kvo, ds.nam as stat, d.parti as parti, d."result" as id_st
                from dosage d 
                inner join rcp_nam rn on rn.id = d.id_rcp 
                inner join dosage_stat ds on ds.id = d."result"
                where d.dat between $1 and $2
                order by d.dat, d.tm 
            `;
            const header = ["id", "Дата", "Время", "Рецептура", "Кол-во, кг", "Статус", "Партия", "id_st"];
            const param = {
                id: { "width": -1 },
                dat: { "width": 80 },
                tm: { "width": 60 },
                rcp: { "width": 190 },
                kvo: { "width": 70 },
                stat: { "width": 105 },
                parti: { "width": 70 },
                id_st: { "width": -1 }
            };
            let data = await autorest.getRoData("Партии дозировки", query, [req.params.dbeg, req.params.dend], header, 1, param);

            for (let i = 0; i < data.rows.length; i++) {
                const row = data.rows[i];
                const id_st = row["id_st"].edit_role;
                let color = "#FFFFFF";
                if (id_st === 1) {
                    color = "#AAFFAA";
                } else if (id_st === 2) {
                    color = "#FFFF00";
                } else if (id_st === 3) {
                    color = "#FFC864";
                }
                for (let j = 0; j < data.fields.length; j++) {
                    const fieldName = data.fields[j].nam;
                    if (row[fieldName]) {
                        row[fieldName].background_role = color;
                    }
                }
            }

            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.get("/elrtr/dosage/report/:dbeg/:dend", async (req, res) => {
        try {

            const headerPart = ["Компонент", "Партия", "Рецепт., кг", "Фактич., кг"];
            const headerComp = ["Компонент", "Рецепт., кг", "Фактич., кг"];

            const queryPart = `
                select m.nam as nam, 
                coalesce(cp.n_s, (CASE WHEN d.parti LIKE '%/%' THEN lpad(split_part(d.parti, '/', 1), 3, '0') || '/' || split_part(d.parti, '/', 2) ELSE d.parti END)) as part,
                sum(d.kvo_comp) as pln, sum(d.kvo_fact) as fct 
                from dosage_spnd d 
                inner join matr m on m.id=d.id_comp 
                inner join dosage g on g.id = d.id_dos 
                left join comp_parti cp on cp.id=d.id_part 
                where g.dat between $1 and $2 
                group by nam, part order by nam
            `;

            const queryComp = `
                select m.nam as nam, 
                sum(d.kvo_comp) as pln, sum(d.kvo_fact) as fct 
                from dosage_spnd d 
                inner join matr m on m.id=d.id_comp 
                inner join dosage g on g.id = d.id_dos 
                where g.dat between $1 and $2 
                group by nam order by nam
            `;

            const query = (req.query.by_part == "true") ? queryPart : queryComp;
            const header = (req.query.by_part == "true") ? headerPart : headerComp;

            const d1 = new Date(req.params["dbeg"]);
            const d2 = new Date(req.params["dend"]);

            const title = "Расход компонентов на линии дозировки с " + locale.insDate(d1) + " по " + locale.insDate(d2);

            let data = await autorest.getRoData(title, query, [req.params.dbeg, req.params.dend], header, 2);

            let sums = {};
            const col_sum = ["pln", "fct"];
            for (let n = 0; n < col_sum.length; n++) {
                sums[col_sum[n]] = 0;
            }
            for (let i = 0; i < data.rows.length; i++) {
                for (let n = 0; n < col_sum.length; n++) {
                    sums[col_sum[n]] += data.rows[i][col_sum[n]].edit_role;
                }
            }
            sums["nam"] = "ИТОГО";
            autorest.insertRow(data,sums,data.rows.length);

            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.patch("/elrtr/dosage/patch/:id_part", bodyParser.json(), async (req, res) => {
        try {
            const allowedFields = ['parti', 'result'];

            let setParts = [];
            let returningFields = ['id']; // ID возвращаем всегда, чтобы фронтенд знал, какая строка обновилась
            let params = [req.params.id_part]; // \$1 — это всегда id_part
            let paramIndex = 2; // Переменные для SET начинаются с \$2

            // Обходим разрешенные поля
            const body = req.body || {};
            allowedFields.forEach(field => {
                if (body[field] !== undefined) {
                    setParts.push(`${field} = $${paramIndex}`);
                    returningFields.push(field);
                    params.push(body[field]);
                    paramIndex++;
                }
            });

            // Если клиент не передал ни одного разрешенного поля
            if (setParts.length === 0) {
                return res.status(400).type('text/plain').send('Нет данных для обновления или поля недопустимы');
            }

            // Выполняем обновление в транзакции
            const data = await db.tx(async t => {
                // Контекст для триггеров
                await autorest.setSqlContext(t, req);

                // Собираем SQL-запрос с динамическим SET и динамическим RETURNING
                const query = `UPDATE dosage SET ${setParts.join(', ')} WHERE id = $1 RETURNING ${returningFields.join(', ')};`;

                return await t.oneOrNone(query, params);
            });

            // Если запись не найдена в БД
            if (!data) {
                return res.status(404).type('text/plain').send('Партия с указанным ID не найдена');
            }

            // Клиент получит объект, содержащий только id и измененные им поля
            res.json(data);

        } catch (error) {
            console.error("Ошибка при обновлении партии дозировки:", error);
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.get("/elrtr/dosage/recipes", async (req, res) => {
        try {
            const header = ["id", "Наименование"];
            const param = {
                id: { "width": -1 }
            };
            const data = await autorest.getRoData("Рецептуры", "select id as id, nam as nam from rcp_nam where lev = 1 order by nam", [], header, 1, param);
            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.get("/elrtr/dosage/recipes/:id", async (req, res) => {
        try {
            const id = Number(req.params.id);
            const header = ["Компонент", "Кол-во, %"];
            const param = {
                nam: { "width": 220 },
                kvo: { "width": 80 }
            };
            const query = `select m.nam as nam, rc.kvo as kvo
                 from rcp_cont rc
                 inner join matr m on rc.id_matr = m.id
                 where rc.id_rcp = $1 and rc.hidden = 0 and m.cod <> 'g'
                 order by nam`;
            const data = await autorest.getRoData("Состав", query, [id], header, 1, param);
            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.get("/elrtr/dosage/recipes/:cex/:id/:mas", async (req, res) => {
        try {
            const id_rcp = toInt(req.params.id, 'id');
            const id_cex = toInt(req.params.cex, 'cex');
            const mas = toNum(req.params.mas, 'mas');
            const date = parseDtm(req);
            const dtm = fmtDate(date) + ' ' + fmtTime(date);

            const query = `select c.nam as nam, c.nbunk as nbunk, coalesce(cp.n_s, c.parti) as parti, c.kvo as kvo, c.kvo_total as kvo_total,
                c.id_bunk as id_bunk, c.id_matr as id_matr, c.id_part as id_part
                from calc_doz($1, $2, $3, $4) as c
                left join comp_parti as cp on cp.id=c.id_part`;
            const header = ["Компонент", "Бункерр", "Партия", "Кол-во, кг", "Общ., кг", "id_bunk", "id_matr", "id_part"];
            const param = {
                id_bunk: { "width": -1 },
                id_matr: { "width": -1 },
                id_part: { "width": -1 }
            };
            const data = await autorest.getRoData("Состав", query, [mas, dtm, id_rcp, id_cex], header, 2, param);
            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.post("/elrtr/dosage/recipes/:cex/:id/:mas", bodyParser.json(), async (req, res) => {
        try {
            const id_rcp = toInt(req.params.id, 'id');
            const id_cex = toInt(req.params.cex, 'cex');
            const mas = toNum(req.params.mas, 'mas');
            const date = parseDtm(req);

            // Ожидаем массив items в JSON: { "items": [...] } или сам массив в корне
            const body = req.body || {};
            const items = Array.isArray(body) ? body : body.items;

            if (!Array.isArray(items) || items.length === 0) {
                const e = new Error("Тело запроса должно содержать непустой массив items");
                e.status = 400;
                throw e;
            }

            // Валидируем и нормализуем ДО транзакции
            const rows = items.map((it, i) => {
                if (!it || typeof it !== 'object') {
                    const e = new Error(`items[${i}] должен быть объектом`);
                    e.status = 400;
                    throw e;
                }
                return {
                    id_matr: toInt(it.id_matr ?? it.idmatr, `items[${i}].id_matr`),
                    kvo: toNum(it.kvo, `items[${i}].kvo`),
                    id_bunk: toInt(it.id_bunk ?? it.idbunk, `items[${i}].id_bunk`),
                    id_part: toInt(it.id_part ?? it.idpart, `items[${i}].id_part`)
                };
            });

            // Обязательные поля не должны быть null — иначе нарушится FK/NOT NULL
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i];
                if (r.id_matr === null || r.kvo === null || r.id_bunk === null) {
                    const e = new Error(
                        `items[${i}]: поля id_matr, kvo, id_bunk обязательны`);
                    e.status = 400;
                    throw e;
                }
            }

            const result = await db.tx(async (t) => {
                if (autorest?.setSqlContext) await autorest.setSqlContext(t, req);

                // 1. Заголовок дозирования
                const dos = await t.one(
                    `insert into dosage (id_rcp, dat, tm, kvo_tot, id_cex)
                 values ($1, $2, $3, $4, $5)
                 returning id`,
                    [id_rcp, fmtDate(date), fmtTime(date), mas, id_cex]
                );

                // 2. Состав — параметризованно, без конкатенации
                const params = [dos.id];
                const valuesSql = rows.map((r, i) => {
                    const b = i * 4 + 2;
                    params.push(r.id_matr, r.kvo, r.id_bunk, r.id_part);
                    return `($1, $${b}, $${b + 1}, $${b + 2}, $${b + 3})`;
                }).join(', ');

                await t.none(
                    `insert into dosage_spnd (id_dos, id_comp, kvo_comp, id_bunk, id_part)
                 values ${valuesSql}`,
                    params
                );

                return dos;
            });

            res.json(result);
        } catch (error) {
            console.error('[elrtr/dosage POST]', error);
            res.status(error.status || 500).json({ error: error.message });
        }
    });

    app.delete("/elrtr/dosage/delete/:id", async (req, res) => {
        try {
            const id = toInt(req.params.id, 'id');
            if (id === null) {
                const e = new Error("Не указан id дозировки");
                e.status = 400;
                throw e;
            }

            const result = await db.tx(async (t) => {
                if (autorest?.setSqlContext) await autorest.setSqlContext(t, req);

                // Блокируем строку на время удаления, чтобы исключить гонку
                // с параллельной правкой статуса / состава.
                const dos = await t.oneOrNone(
                    'select id, "result" from dosage where id = $1 for update',
                    [id]
                );
                if (!dos) {
                    const e = new Error("Дозировка не найдена");
                    e.status = 404;
                    throw e;
                }

                // (Опционально) запрет удаления обработанных дозировок.
                //
                // if (dos.result !== 1) {
                //     const e = new Error("Нельзя удалить обработанную дозировку");
                //     e.status = 409;
                //     throw e;
                // }

                // 1. Дочерние строки
                const delSpnd = await t.result(
                    'delete from dosage_spnd where id_dos = $1',
                    [id]
                );

                // 2. Заголовок
                const delDos = await t.result(
                    'delete from dosage where id = $1',
                    [id]
                );

                return {
                    id,
                    deleted_dosage: delDos.rowCount,
                    deleted_spnd: delSpnd.rowCount
                };
            });

            res.json(result);
        } catch (error) {
            console.error('[elrtr/dosage DELETE]', error);
            res.status(error.status || 500).json({ error: error.message });
        }
    });
}