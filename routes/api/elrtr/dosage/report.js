const db = require('../../../../postgres.js');
const autorest = require('../../../../autorest/autorest.js');
const bodyParser = require('body-parser');
//const locale = require('../../../../locale.js');

module.exports = function (app) {
    app.get("/elrtr/dosage/report/pack/:dbeg/:dend", async (req, res) => {
        try {
            const query = `
                select p.id, p.n_s, p.dat_part, e.marka, p.diam, ev.nam, kvos.upack, kvos.brk, kvos.loss, kvos.garb, kvos.zames 
                       from 
                           (select parts.id_part, coalesce(pack.kvo,0.0) as upack, coalesce(break.kvo,0.0)  as brk, 
                               coalesce(prod.loss,0.0) as loss,coalesce(garbage.garb,0.0) as garb, coalesce(zam.zames,0.0) as zames 
                               from 
                                   (select distinct id_part from 
                                       ((select id_part from parti_pack pk inner join parti_nakl nk on nk.id=pk.id_nakl 
                                           where nk.tip=1 and nk.dat between $1 and $2) 
                                       union 
                                           (select id_part from parti_break br inner join parti_nakl nk on nk.id=br.id_nakl 
                                           where nk.tip=2 and nk.dat between $1 and $2) 
                                       union 
                                           (select id_part from part_prod where dat between $1 and $2) 
                                       union 
                                           (select id_part from parti_zam_break where dat between $1 and $2) 
                                        ) as pids 
                                   where id_part>0 order by id_part ) as parts 
                               left join 
                                   (select id_part, sum(kvo) as kvo from parti_pack pk inner join  parti_nakl nk on nk.id=pk.id_nakl 
                                   where nk.tip=1 and nk.dat between $1 and $2 
                                   group by id_part) as pack on pack.id_part=parts.id_part 
                               left join 
                                   (select id_part, sum(kvo) as kvo from parti_break br inner join parti_nakl nk on nk.id=br.id_nakl 
                                   where nk.tip=2 and nk.dat between $1 and $2 
                                   group by id_part) as break on break.id_part=parts.id_part 
                               left join 
                                   (select id_part, sum(loss) as loss from part_prod 
                                   where dat between $1 and $2 
                                   group by id_part) as prod on prod.id_part=parts.id_part 
                               left join 
                                   (select id_part, sum(garb) as garb from part_prod 
                                   where dat between $1 and $2 
                                   group by id_part) as garbage on garbage.id_part=parts.id_part 
                               left join 
                                    (select id_part, sum(kvo) as zames from parti_zam_break 
                                    where dat between $1 and $2 
                                    group by id_part) as zam on zam.id_part=parts.id_part 
                           ) as kvos 
                       inner join parti p on p.id=kvos.id_part 
                       inner join elrtr e on e.id=p.id_el 
                       inner join elrtr_vars ev on ev.id = p.id_var 
                       order by n_s
            `;
            const header = ["id", "Партия", "Дата", "Марка", "Диам.", "Вариант", "Упаков.", "В брак", "Потери прес.", "Отх. мусор", "Шихта брак"];
            const param = {
                id: { "width": -1 }
            };
            const data = await autorest.getRoData("Упаковка парртий", query, [req.params.dbeg, req.params.dend], header, 1, param);
            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });

    app.post("/elrtr/dosage/report/pack", bodyParser.json(), async (req, res) => {
        try {
            const data = await db.any('SELECT * FROM rasxod.calc_report($1::jsonb)',[JSON.stringify(req.body)]);
            res.json(data);
        } catch (error) {
            res.status(500).type('text/plain').send(error.message);
        }
    });
};