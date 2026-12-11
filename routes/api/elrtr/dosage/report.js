const db = require('../../../../postgres.js');
const autorest = require('../../../../autorest/autorest.js');
const bodyParser = require('body-parser');

// ============================================================
// JOIN-разрешение измерений (общее для pack и rec)
// ============================================================
const DIM_COLS = `
    p2.n_s || '-' || p2.yea AS parti,
    e.marka,
    CAST(p2.diam AS varchar(3)) AS diam,
    CASE WHEN p2.id_var <> 1 THEN ' /' || ev.nam || '/' ELSE '' END AS var,
    et.nam AS grp,
    COALESCE(p.nam || ' ф ' || d2.sdim, m.nam) AS comp,
    x.cmp_part AS comp_part,
    m.cod AS cod
`;

const DIM_JOINS = `
    LEFT JOIN matr m         ON m.id  = x.id_matr AND x.id_dim  = -1
    LEFT JOIN provol p       ON p.id  = x.id_matr AND x.id_dim <> -1
    LEFT JOIN diam d2        ON d2.id = x.id_dim  AND x.id_dim <> -1
    INNER JOIN parti p2      ON p2.id = x.id_part
    INNER JOIN elrtr_vars ev ON ev.id = p2.id_var
    INNER JOIN elrtr e       ON e.id  = p2.id_el
    INNER JOIN el_types et   ON et.id = e.id_vid
`;

// ============================================================
// Описание вариантов отчётов
// ============================================================
const PACK_META = {
    part: {
        title: 'Расход компонентов по партиям',
        header: ["Партия", "Марка", "Ф", "Вариант", "Группа", "Компонент", "Парт.комп.",
            "Упаков.", "В брак", "Дроб.руб.", "Безв.пот.", "Возв.пот.", "Шихт.брак", "Возврат"],
        cols: ['parti', 'marka', 'diam', 'var', 'grp', 'comp', 'comp_part'],
        meas: ['prod', 'brk', 'loss_drb', 'loss_prs', 'prs', 'dry', 'real_return'],
        dec: 2, agg: false,
        orderBy: 'e.cod, e.comp, e.parti, e.marka, e.diam, e.var'
    },
    mark: {
        title: 'Расход компонентов по маркам',
        header: ["Марка", "Ф", "Вариант", "Группа", "Компонент", "Парт.комп.",
            "Упаков.", "В брак", "Дроб.руб.", "Безв.пот.", "Возв.пот.", "Шихт.брак", "Возврат"],
        cols: ['marka', 'diam', 'var', 'grp', 'comp', 'comp_part'],
        meas: ['prod', 'brk', 'loss_drb', 'loss_prs', 'prs', 'dry', 'real_return'],
        dec: 2, agg: true,
        groupByExtra: ['cod'],
        orderBy: 'e.cod, e.comp, e.marka, e.diam, e.var, e.grp, e.comp_part'
    },
    group: {
        title: 'Расход компонентов по группам',
        header: ["Группа", "Компонент", "Парт.комп.",
            "Упаков.", "В брак", "Дроб.руб.", "Безв.пот.", "Возв.пот.", "Шихт.брак", "Возврат"],
        cols: ['grp', 'comp', 'comp_part'],
        meas: ['prod', 'brk', 'loss_drb', 'loss_prs', 'prs', 'dry', 'real_return'],
        dec: 2, agg: true,
        groupByExtra: ['cod'],
        orderBy: 'e.cod, e.comp, e.comp_part, e.grp'
    },
    partcomp: {
        title: 'Расход компонентов по партиям компонентов',
        header: ["Компонент", "Парт.комп.",
            "Упаков.", "В брак", "Дроб.руб.", "Безв.пот.", "Возв.пот.", "Шихт.брак", "Возврат"],
        cols: ['comp', 'comp_part'],
        meas: ['prod', 'brk', 'loss_drb', 'loss_prs', 'prs', 'dry', 'real_return'],
        dec: 2, agg: true,
        groupByExtra: ['cod'],
        orderBy: 'e.cod, e.comp, e.comp_part'
    },
    comp: {
        title: 'Расход компонентов по компонентам',
        header: ["Компонент", "Упаков.", "В брак", "Дроб.руб.", "Безв.пот.", "Возв.пот.", "Шихт.брак", "Возврат"],
        cols: ['comp'],
        meas: ['prod', 'brk', 'loss_drb', 'loss_prs', 'prs', 'dry', 'real_return'],
        dec: 2, agg: true,
        groupByExtra: ['cod'],
        orderBy: 'e.cod, e.comp'
    }
};

const REC_META = {
    part: {
        title: 'Отходы шихты по партиям',
        header: ["Партия", "Марка", "Ф", "Вл. отходы", "Сух. отходы"],
        cols: ['parti', 'marka', 'diam'],
        meas: ['wtsh', 'drsh'],
        dec: 2, agg: true,
        orderBy: 'e.marka, e.diam, e.parti'
    },
    mark: {
        title: 'Отходы шихты',
        header: ["Марка", "Ф", "Вл. отходы", "Сух. отходы"],
        cols: ['marka', 'diam'],
        meas: ['wtsh', 'drsh'],
        dec: 2, agg: true,
        orderBy: 'e.marka, e.diam'
    }
};

const DIFF_META = {
    part: {
        title: 'Сравнение опрессовки и упаковки по партиям',
        header: ["Партия", "Марка", "Ф", "Вариант",
            "Шихта упак.", "Шихта прес.", "Ж.ст. упак.", "Ж.ст. прес.",
            "Пров. упак.", "Пров. прес.", "Элект. упак.", "Элект. прес."],
        cols: ['parti', 'marka', 'diam', 'var'],
        meas: ['shcht_pack', 'shcht_fact', 'glass_pack', 'glass_fact',
            'prov_pack', 'prov_fact', 'els_pack', 'els_fact'],
        dec: 2, agg: false,
        orderBy: 'e.parti'
    },
    mark: {
        title: 'Сравнение опрессовки и упаковки по маркам',
        header: ["Марка", "Ф", "Вариант",
            "Шихта упак.", "Шихта прес.", "Ж.ст. упак.", "Ж.ст. прес.",
            "Пров. упак.", "Пров. прес.", "Элект. упак.", "Элект. прес."],
        cols: ['marka', 'diam', 'var'],
        meas: ['shcht_pack', 'shcht_fact', 'glass_pack', 'glass_fact',
            'prov_pack', 'prov_fact', 'els_pack', 'els_fact'],
        dec: 2, agg: true,
        orderBy: 'e.marka, e.diam, e.var'
    }
};

// ============================================================
// Валидация параметров
// ============================================================
function validateParams(body) {
    const p = body?.params;
    if (!Array.isArray(p) || !p.length) {
        const e = new Error("params должен быть непустым массивом");
        e.status = 400;
        throw e;
    }

    const cleaned = [];
    for (let i = 0; i < p.length; i++) {
        const it = p[i];
        if (!it || typeof it !== 'object' || !Number.isInteger(Number(it.id_prt))) {
            const e = new Error(`params[${i}]: не указан целочисленный id_prt`);
            e.status = 400;
            throw e;
        }
        const k = {
            k_prod: Number(it.k_prod) || 0,
            k_break: Number(it.k_break) || 0,
            k_wast: Number(it.k_wast) || 0,
            k_garb: Number(it.k_garb) || 0,
            k_dry: Number(it.k_dry) || 0
        };
        const any = Object.values(k).some(v => v !== 0);
        if (!any) continue; // пустая партия — пропускаем
        cleaned.push({ id_prt: Number(it.id_prt), ...k });
    }
    if (!cleaned.length) {
        const e = new Error("Все выбранные партии пусты (все k_* = 0) — нечего считать");
        e.status = 400;
        throw e;
    }
    return cleaned;
}

// ============================================================
// Построители SQL для вариантов
// ============================================================
function buildPackBlock(name, cfg, source) {
    const colsSel = cfg.cols.map(c => `e.${c}`).join(', ');
    const measSel = cfg.agg
        ? cfg.meas.map(m => `SUM(e.${m})::real AS ${m}`).join(', ')
        : cfg.meas.map(m => `e.${m}`).join(', ');
    const groupBy = cfg.agg
        ? `GROUP BY ${[...cfg.cols, ...(cfg.groupByExtra || [])]
            .map(c => `e.${c}`).join(', ')}`
        : '';
    return `
        SELECT 'pack_${name}'::text AS variant,
               COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb) AS data
        FROM (
            SELECT ${colsSel}, ${measSel}
            FROM ${source} e
            ${groupBy}
            ORDER BY ${cfg.orderBy}
        ) t
    `;
}

function buildRecBlock(name, cfg) {
    const colsSel = cfg.cols.map(c => `e.${c}`).join(', ');
    const measSel = cfg.meas.map(m => `SUM(e.${m})::real AS ${m}`).join(', ');
    const groupBy = `GROUP BY ${cfg.cols.map(c => `e.${c}`).join(', ')}`;
    const orderBy = cfg.orderBy || cfg.cols.map(c => `e.${c}`).join(', ');
    return `
        SELECT 'rec_${name}'::text AS variant,
               COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb) AS data
        FROM (
            SELECT ${colsSel}, ${measSel}
            FROM rec_enriched e
            ${groupBy}
            ORDER BY ${orderBy}
        ) t
    `;
}

function buildDiffBlock(name, cfg) {
    const colsSel = cfg.cols.map(c => `e.${c}`).join(', ');
    const measSel = cfg.agg
        ? cfg.meas.map(m => `SUM(e.${m})::real AS ${m}`).join(', ')
        : cfg.meas.map(m => `e.${m}`).join(', ');
    const groupBy = cfg.agg
        ? `GROUP BY ${cfg.cols.map(c => `e.${c}`).join(', ')}`
        : '';
    return `
        SELECT 'diff_${name}'::text AS variant,
               COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb) AS data
        FROM (
            SELECT ${colsSel}, ${measSel}
            FROM diff_enriched e
            ${groupBy}
            ORDER BY ${cfg.orderBy}
        ) t
    `;
}

function buildAllQuery() {
    const packBlocks = Object.entries(PACK_META)
        .map(([n, c]) => buildPackBlock(n, c, 'pack_enriched'));
    const recBlocks = Object.entries(REC_META).map(([n, c]) => buildRecBlock(n, c));
    const diffBlocks = Object.entries(DIFF_META).map(([n, c]) => buildDiffBlock(n, c));

    return `
        WITH
        pack_raw AS MATERIALIZED (
            SELECT * FROM rasxod.calc_report_safe($1::jsonb)
        ),
        pack_enriched AS MATERIALIZED (
            SELECT ${DIM_COLS},
                   x.prod, x.brk, x.loss_drb, x.loss_prs,
                   x.prs, x.dry, x.real_return
            FROM pack_raw x
            ${DIM_JOINS}
        ),
        pack_dr AS MATERIALIZED (
            SELECT id_part, COALESCE(SUM(prs), 0) AS drsh
            FROM pack_raw
            GROUP BY id_part
        ),
        pack_wt AS (
            SELECT id_part, COALESCE(SUM(loss), 0) AS wtsh
            FROM part_prod
            WHERE id_part IN (SELECT id_part FROM pack_dr)
            GROUP BY id_part
        ),
        rec_enriched AS MATERIALIZED (
            SELECT p2.n_s || '-' || p2.yea AS parti,
                   e.marka,
                   CAST(p2.diam AS varchar(3)) AS diam,
                   dr.drsh,
                   COALESCE(wt.wtsh, 0) AS wtsh
            FROM pack_dr dr
            LEFT JOIN pack_wt wt    ON wt.id_part = dr.id_part
            INNER JOIN parti p2     ON p2.id = dr.id_part
            INNER JOIN elrtr e      ON e.id  = p2.id_el
        ),
        diff_raw AS MATERIALIZED (
            SELECT * FROM rasxod.calc_diff($1::jsonb)
        ),
        diff_enriched AS MATERIALIZED (
            SELECT x.shcht_pack, x.shcht_fact, x.glass_pack, x.glass_fact,
                   x.prov_pack, x.prov_fact, x.els_pack, x.els_fact,
                   p2.n_s || '-' || p2.yea AS parti,
                   e.marka,
                   CAST(p2.diam AS varchar(3)) AS diam,
                   CASE WHEN p2.id_var <> 1 THEN ' /' || ev.nam || '/' ELSE '' END AS var
            FROM diff_raw x
            INNER JOIN parti p2      ON p2.id = x.id_part
            INNER JOIN elrtr_vars ev ON ev.id = p2.id_var
            INNER JOIN elrtr e       ON e.id  = p2.id_el
        )
        ${[...packBlocks, ...recBlocks, ...diffBlocks].join('\nUNION ALL\n')}
    `;
}

// ============================================================
// Форматирование ответа для RestRoTableModel (fields + rows)
// ============================================================
function formatVariant(rawArray, cfg) {
    const fields = [];
    let i = 0;
    for (const c of cfg.cols) {
        fields.push({
            nam: c, udt_name: 'varchar', snam: cfg.header[i] || c,
            dec: 0, width: 0
        });
        i++;
    }
    for (const m of cfg.meas) {
        fields.push({
            nam: m, udt_name: 'float4', snam: cfg.header[i] || m,
            dec: cfg.dec, width: 0
        });
        i++;
    }

    const rows = (rawArray || []).map(row => {
        const out = {};
        for (const f of fields) {
            const v = (row[f.nam] === undefined) ? null : row[f.nam];
            out[f.nam] = {
                edit_role: v,
                display_role: autorest.getDisplay(v, f.udt_name, f.dec, true),
                background_role: '#FFFFFF',
                tooltip_role: ''
            };
        }
        return out;
    });

    return { title: cfg.title || '', fields, rows };
}

// ============================================================
// Модуль
// ============================================================
module.exports = function (app) {

    // GET — список партий за период (для выбора в UI)
    app.get("/elrtr/dosage/report/pack/:dbeg/:dend", async (req, res) => {
        try {
            const dateRe = /^\d{4}-\d{2}-\d{2}$/;
            if (!dateRe.test(req.params.dbeg) || !dateRe.test(req.params.dend)) {
                const e = new Error("Неверный формат даты (ожидается YYYY-MM-DD)");
                e.status = 400;
                throw e;
            }
            const query = `
                select p.id, p.n_s, p.dat_part, e.marka, p.diam, ev.nam,
                       kvos.upack, kvos.brk, kvos.loss, kvos.garb, kvos.zames
                from (
                    select parts.id_part,
                           coalesce(pack.kvo,0.0)     as upack,
                           coalesce(brk.kvo,0.0)      as brk,
                           coalesce(prd.loss,0.0)     as loss,
                           coalesce(gbg.garb,0.0)     as garb,
                           coalesce(zam.zames,0.0)    as zames
                    from (
                        select distinct id_part from (
                            (select id_part from parti_pack pk
                                inner join parti_nakl nk on nk.id=pk.id_nakl
                                where nk.tip=1 and nk.dat between $1::date and $2::date)
                            union
                            (select id_part from parti_break bp
                                inner join parti_nakl nk on nk.id=bp.id_nakl
                                where nk.tip=2 and nk.dat between $1::date and $2::date)
                            union
                            (select id_part from part_prod
                                where dat between $1::date and $2::date)
                            union
                            (select id_part from parti_zam_break
                                where dat between $1::date and $2::date)
                        ) pids
                        where id_part > 0 order by id_part
                    ) parts
                    left join (select id_part, sum(kvo) as kvo from parti_pack pk
                                 inner join parti_nakl nk on nk.id=pk.id_nakl
                                 where nk.tip=1 and nk.dat between $1::date and $2::date
                                 group by id_part) pack on pack.id_part=parts.id_part
                    left join (select id_part, sum(kvo) as kvo from parti_break bp
                                 inner join parti_nakl nk on nk.id=bp.id_nakl
                                 where nk.tip=2 and nk.dat between $1::date and $2::date
                                 group by id_part) brk on brk.id_part=parts.id_part
                    left join (select id_part, sum(loss) as loss from part_prod
                                 where dat between $1::date and $2::date
                                 group by id_part) prd on prd.id_part=parts.id_part
                    left join (select id_part, sum(garb) as garb from part_prod
                                 where dat between $1::date and $2::date
                                 group by id_part) gbg on gbg.id_part=parts.id_part
                    left join (select id_part, sum(kvo) as zames from parti_zam_break
                                 where dat between $1::date and $2::date
                                 group by id_part) zam on zam.id_part=parts.id_part
                ) kvos
                inner join parti p       on p.id  = kvos.id_part
                inner join elrtr e       on e.id  = p.id_el
                inner join elrtr_vars ev on ev.id = p.id_var
                order by p.n_s
            `;
            const header = ["id", "Партия", "Дата", "Марка", "Диам.", "Вариант",
                "Упаков.", "В брак", "Потери прес.", "Отх. мусор", "Шихта брак"];
            const param = { id: { "width": -1 } };
            const data = await autorest.getRoData(
                "Упаковка партий", query,
                [req.params.dbeg, req.params.dend], header, 1, param);
            res.json(data);
        } catch (error) {
            console.error('[GET report/pack]', error);
            res.status(500).type('text/plain').send(error.message);
        }
    });

    // POST — ОДИН расчёт: calc_report + calc_diff, все варианты разом
    app.post("/elrtr/dosage/report/all", bodyParser.json({ limit: '10mb' }), async (req, res) => {
        try {
            const params = validateParams(req.body);

            const raw = await db.any(buildAllQuery(), [JSON.stringify(params)]);

            const result = { pack: {}, rec: {}, diff: {} };
            for (const r of raw) {
                const arr = r.data || [];
                const v = r.variant;
                if (v.startsWith('pack_')) {
                    const name = v.substring(5);
                    result.pack[name] = formatVariant(arr, PACK_META[name]);
                } else if (v.startsWith('rec_')) {
                    const name = v.substring(4);
                    result.rec[name] = formatVariant(arr, REC_META[name]);
                } else if (v.startsWith('diff_')) {
                    const name = v.substring(5);
                    result.diff[name] = formatVariant(arr, DIFF_META[name]);
                }
            }

            res.json(result);
        } catch (error) {
            console.error('[report/all]', error);
            res.status(500).type('text/plain').send(error.message);
        }
    });
};