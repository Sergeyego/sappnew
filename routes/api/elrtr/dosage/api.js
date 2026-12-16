module.exports = function (app) {
    const db = require('../../../../postgres.js');
    const autorest = require('../../../../autorest/autorest.js'); // если RLS включён — нужен setSqlContext
    const XMLBuilder = require('fast-xml-builder').default;
    const { XMLParser } = require('fast-xml-parser');
    const bodyParser = require('body-parser');

    // Парсим любой XML в строку, а потом конвертируем в JS-объект
    const xmlTextParser = bodyParser.text({ type: ['application/xml', 'text/xml'] });
    const xmlParser = new XMLParser({ parseTagValue: false, parseAttributeValue: false });
    const builder = new XMLBuilder({ format: false, arrayNodeName: 'item' });

    // ==========================================
    // Хелперы
    // ==========================================

    const sendXml = (res, data) => {
        const inner = builder.build(data);
        res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8" ?><root>' + inner + '</root>');
    };

    const sendError = (res, error) => {
        console.error('[dosage]', error);
        res.status(error.status || 500).type('text/plain').send(error.message || String(error));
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

    // Статусы дозировки. Порядок намеренно не по возрастанию id —
    // 1 (Отдозирована) финальный, поэтому ниже он последним по смыслу.
    const DOSAGE_STATUS = {
        0: 'Новая',
        2: 'Подготовлена',
        3: 'Дозирование',
        1: 'Отдозирована'
    };

    // Разрешённые переходы: 0→1, 0→2, 2→1, 2→3, 3→1
    const DOSAGE_TRANSITIONS = {
        0: [1, 2],
        2: [1, 3],
        3: [1]
        // 1 — терминальный, переходов нет
    };

    // ==========================================
    // GET: Рецепты для дозирования
    // ==========================================

    app.get("/elrtr/dosage/work", async (req, res) => {
        try {
            const data = await db.any(
                `select d.id as id, rn.nam as nam, to_char(d.dat + d.tm, 'DD.MM.YY HH24:MI') as dtm, d.kvo_tot as kvo
                from dosage d 
                inner join rcp_nam rn on rn.id = d.id_rcp 
                where d."result" = 2
                order by rn.nam, d.dat, d.tm `,[]
            );
            sendXml(res, data);
        } catch (error) {
            sendError(res, error);
        }
    });

    app.get("/elrtr/dosage/work/:id", async (req, res) => {
        try {
            const id = toInt(req.params.id, 'id');
            const data = await db.any(
                `select 'Компонент '||floor(random()*(1000-1)+1) as num,
                    coalesce(cp.n_s, (CASE WHEN ds.parti LIKE '%/%' THEN lpad(split_part(ds.parti, '/', 1), 3, '0') || '/' || split_part(ds.parti, '/', 2) ELSE ds.parti END)) as parti,
                    ds.kvo_comp as kvo, b.is_tiny as tiny, b.nomer as nbunk, ds.id_bunk as id_bunk, m.nam as nam, ds.id_comp as id_matr
                    from dosage_spnd ds 
                    left join comp_parti cp on cp.id = ds.id_part 
                    inner join bunk b on b.id=ds.id_bunk 
                    inner join matr m on m.id=ds.id_comp 
                    inner join dosage d on d.id=ds.id_dos 
                    where ds.id_dos = $1 and d."result" = 2
                    order by m.sort_order, b.is_tiny, CASE WHEN d.id_cex = 2 THEN b.nomer ELSE -b.nomer END, ds.kvo_comp, ds.id_comp`,
                [id]
            );
            sendXml(res, data);
        } catch (error) {
            sendError(res, error);
        }
    });

    // ==========================================
    // POST: Обновление факта и результата
    // ==========================================

    app.post("/elrtr/dosage/dosage/:iddos/:idcomp/:idbunk", xmlTextParser, async (req, res) => {
        try {
            const iddos = toInt(req.params.iddos, 'iddos');
            const idcomp = toInt(req.params.idcomp, 'idcomp');
            const idbunk = toInt(req.params.idbunk, 'idbunk');

            const body = xmlParser.parse(req.body || '')?.root || {};
            const kvofact = toNum(body.kvofact, 'kvofact');

            const data = await db.tx(async (t) => {
                if (autorest?.setSqlContext) await autorest.setSqlContext(t, req);
                return await t.any(
                    `update dosage_spnd set kvo_fact = $1
                     where id_dos = $2 and id_comp = $3 and id_bunk = $4
                     returning id_dos, id_comp, id_bunk`,
                    [kvofact, iddos, idcomp, idbunk]
                );
            });

            sendXml(res, data);
        } catch (error) {
            sendError(res, error);
        }
    });

    app.post("/elrtr/dosage/result/:iddos", xmlTextParser, async (req, res) => {
        try {
            const iddos = toInt(req.params.iddos, 'iddos');
            if (iddos === null) {
                const e = new Error("Не указан iddos");
                e.status = 400;
                throw e;
            }

            const body = xmlParser.parse(req.body || '')?.root || {};
            const newResult = toInt(body.result, 'result');
            if (newResult === null) {
                const e = new Error("Не указан result");
                e.status = 400;
                throw e;
            }

            if (!(newResult in DOSAGE_STATUS)) {
                const e = new Error(
                    `Недопустимое значение result: ${newResult}. ` +
                    `Допустимые: ${Object.keys(DOSAGE_STATUS).join(', ')}`);
                e.status = 400;
                throw e;
            }

            const data = await db.tx(async (t) => {
                if (autorest?.setSqlContext) await autorest.setSqlContext(t, req);

                const row = await t.oneOrNone(
                    `select id, "result" from dosage where id = $1 for update`,
                    [iddos]
                );
                if (!row) {
                    const e = new Error("Дозировка не найдена");
                    e.status = 404;
                    throw e;
                }

                // null трактуем как 0 (новая — статус ещё не проставлен)
                const cur = (row.result === null) ? 0 : row.result;
                const allowed = DOSAGE_TRANSITIONS[cur] || [];

                if (!allowed.includes(newResult)) {
                    const curName = DOSAGE_STATUS[cur] || `неизвестный (${cur})`;
                    const newName = DOSAGE_STATUS[newResult];
                    const allowedNames = allowed.length
                        ? allowed.map(s => `${DOSAGE_STATUS[s]} (${s})`).join(', ')
                        : 'нет';

                    const e = new Error(
                        `Недопустимый переход статуса: ` +
                        `«${curName}» (${cur}) → «${newName}» (${newResult}). ` +
                        `Допустимые из текущего: ${allowedNames}`);
                    e.status = 409;
                    throw e;
                }

                return await t.one(
                    `update dosage set result = $1 where id = $2
                 returning id, "result"`,
                    [newResult, iddos]
                );
            });

            sendXml(res, data);
        } catch (error) {
            sendError(res, error);
        }
    });
};