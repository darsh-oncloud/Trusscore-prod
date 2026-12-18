/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @NModuleScope SameAccount
 *
 * BambooHR -> NetSuite Employee UPDATE sync
 * ------------------------------------------
 * Source : BambooHR Custom Report 357  (GET /api/v1/custom-reports/357)
 * Match  : BambooHR employeeNumber  ->  NetSuite employee custentity_tc_bamboo_id
 * Action : Updates EXISTING employees only (never creates).
 *          Only changed fields are written; record is saved only if something changed.
 *
 * Report columns used:
 *   employeeNumber, lastNameFirstName, employmentStatus,
 *   employmentStatusEffectiveDate, hireDate,
 *   customTable4873 (Mileage Rate  e.g. "0.70 CAD"),
 *   customTable4874 (Fuel Surcharge e.g. "0.06 CAD" or ""),
 *   customTable4875 (Unit of Measure "km" / "mi")
 */
define(['N/https', 'N/search', 'N/record', 'N/runtime', 'N/encode', 'N/format', 'N/log'],
  (https, search, record, runtime, encode, format, log) => {

    const COMPANY_DOMAIN = 'trusscore';

    const REPORT_ID = '357';
    const PAGE_SIZE = 1000;

    /**
     * SINGLE-EMPLOYEE TEST MODE
     * Only the BambooHR row with this employeeNumber is processed.
     * Set to null (or '') to sync everyone again.
     */
    const ONLY_EMPLOYEE_NUMBER = '';   //570, Soni, Dhruv

    /** Set true to also update first/last name from "Last, First". */
    const UPDATE_NAMES = false;

    /**
     * NetSuite field IDs.  >>> CONFIRM / REPLACE THE PLACEHOLDERS <<<
     * Leave a value as null to skip that field. If a field ID doesn't exist on
     * the employee form, the script logs it and skips it (no crash).
     * Field type is detected automatically (List -> setText, Date, Number, Text).
     */
    const NS_FIELDS = {
      hireDate:             'hiredate',
      mileageRate:          'custentity_mileage_rate',
      fuelSurcharge:        'custentity_fuel_surcharge',
      unitOfMeasure:        'custentity_unit_of_measure',
      employmentStatus:     'employeestatus',            // list: Full-Time, Part-Time, Contractor, ...
      employmentStatusDate: 'custentity_effective_date'
    };

    // ---------------------------------------------------------------------
    // GET INPUT DATA
    // ---------------------------------------------------------------------
    function getInputData() {
      const reportId = REPORT_ID;

      const authKey = https.createSecureString({ input: '{custsecret_tc_bamboo_key}:x' });
      authKey.convertEncoding({ fromEncoding: encode.Encoding.UTF_8, toEncoding: encode.Encoding.BASE_64 });
      const authHeader = https.createSecureString({ input: 'Basic ' });
      authHeader.appendSecureString({ secureString: authKey, keepEncoding: true });

      const headers = { Authorization: authHeader, Accept: 'application/json' };

      const rows = [];
      let page = 1;
      let totalPages = 1;

      do {
        const url = 'https://' + COMPANY_DOMAIN + '.bamboohr.com/api/v1/custom-reports/' +
          reportId + '?page=' + page + '&page_size=' + PAGE_SIZE;
        const resp = https.get({ url: url, headers: headers });
log.debug('resp',resp)
        if (resp.code !== 200) {
          throw new Error('BambooHR HTTP ' + resp.code + ': ' + resp.body);
        }

        const body = JSON.parse(resp.body);
        (body.data || []).forEach((r) => rows.push(r));

        const p = body.pagination || {};
        totalPages = p.total_pages || 1;
        log.debug('BambooHR page ' + page + '/' + totalPages, 'rows so far: ' + rows.length);
        page++;
      } while (page <= totalPages && page <= 50);

      log.audit('BambooHR rows fetched', rows.length);
      let input = rows.filter((r) => !isEmpty(r.employeeNumber));

      if (!isEmpty(ONLY_EMPLOYEE_NUMBER)) {
        const target = String(ONLY_EMPLOYEE_NUMBER).trim();
        input = input.filter((r) => String(r.employeeNumber).trim() === target);
        if (input.length === 0) {
          log.error('Single-employee mode', 'Emp# ' + target + ' not found in BambooHR report ' + reportId);
        } else {
          log.audit('Single-employee mode', 'Processing only Emp# ' + target +
            ' (' + input[0].lastNameFirstName + ')  row: ' + JSON.stringify(input[0]));
        }
      }

      return input;
    }

    // ---------------------------------------------------------------------
    // MAP - one BambooHR row per call
    // ---------------------------------------------------------------------
    function map(context) {
      const row = JSON.parse(context.value);
      const empNum = String(row.employeeNumber).trim();

      try {
        const matches = findEmployeesByEmpNumber(empNum);

        if (matches.length === 0) {
          context.write({ key: 'notFound', value: empNum + ' (' + row.lastNameFirstName + ')' });
          return;
        }
        if (matches.length > 1) {
          context.write({ key: 'duplicate', value: empNum + ' -> NS ids ' + matches.join(',') });
          return;
        }

        const nsId = matches[0];
        const emp = record.load({ type: record.Type.EMPLOYEE, id: nsId, isDynamic: false });
        const changes = [];

        // --- Names ---
        if (UPDATE_NAMES && !isEmpty(row.lastNameFirstName)) {
          const name = splitName(row.lastNameFirstName);
          applyField(emp, 'firstname', name.first, changes);
          applyField(emp, 'lastname', name.last, changes);
        }

        // --- Status & dates ---
        applyField(emp, NS_FIELDS.hireDate, row.hireDate, changes);
        applyField(emp, NS_FIELDS.employmentStatus, row.employmentStatus, changes);
        applyField(emp, NS_FIELDS.employmentStatusDate, row.employmentStatusEffectiveDate, changes);

        // --- Mileage ---
        // null  = BambooHR has no value yet (new hire) -> leave NetSuite alone
        // ""    = explicitly blank in BambooHR       -> clear in NetSuite
        if (row.customTable4873 !== null && row.customTable4873 !== undefined) {
          applyField(emp, NS_FIELDS.mileageRate, row.customTable4873, changes);
        }
        if (row.customTable4874 !== null && row.customTable4874 !== undefined) {
          applyField(emp, NS_FIELDS.fuelSurcharge, row.customTable4874, changes);
        }
        if (row.customTable4875 !== null && row.customTable4875 !== undefined) {
          applyField(emp, NS_FIELDS.unitOfMeasure, row.customTable4875, changes);
        }

        if (changes.length) {
          emp.save({ ignoreMandatoryFields: true });
          log.audit('Updated NS ' + nsId + ' / Emp# ' + empNum, changes.join(' | '));
          context.write({ key: 'updated', value: empNum });
        } else {
          context.write({ key: 'unchanged', value: empNum });
        }

      } catch (e) {
        log.error('Error on Emp# ' + empNum, e);
        context.write({ key: 'error', value: empNum + ': ' + (e.message || e) });
      }
    }

    // ---------------------------------------------------------------------
    // REDUCE / SUMMARIZE
    // ---------------------------------------------------------------------
    function reduce(context) {
      context.write({ key: context.key, value: JSON.stringify(context.values) });
    }

    function summarize(summary) {
      if (summary.inputSummary.error) log.error('getInputData error', summary.inputSummary.error);
      summary.mapSummary.errors.iterator().each((k, err) => { log.error('Map error ' + k, err); return true; });

      const totals = {};
      summary.output.iterator().each((key, value) => {
        const list = JSON.parse(value);
        totals[key] = list.length;
        if (key !== 'unchanged' && key !== 'updated') log.audit(key + ' list', list);
        return true;
      });
      log.audit('Sync totals', totals);
    }

    // ---------------------------------------------------------------------
    // HELPERS
    // ---------------------------------------------------------------------

    /**
     * Sets a field only if the value differs. Detects field type:
     *  select/multiselect -> setText, date -> Date object,
     *  numeric -> number ("0.70 CAD" stored as 0.70), text -> value as-is ("0.70 CAD").
     */
    function applyField(rec, fieldId, rawValue, changes) {
      if (!fieldId || rawValue === undefined || rawValue === null) return;

      const field = rec.getField({ fieldId: fieldId });
      if (!field) {
        log.audit('Field not on employee record - skipped', fieldId);
        return;
      }

      const type = field.type;
      const newStr = String(rawValue).trim();

      if (type === 'select' || type === 'multiselect') {
        const cur = rec.getText({ fieldId: fieldId }) || '';
        if (cur !== newStr) {
          try {
            rec.setText({ fieldId: fieldId, text: newStr });
            changes.push(fieldId + ': "' + cur + '" -> "' + newStr + '"');
          } catch (e) {
            // value not in the NetSuite list - skip this field, keep the other updates
            log.error('List value not found - ' + fieldId, '"' + newStr + '" does not exist in NetSuite list. ' + (e.message || e));
          }
        }
        return;
      }

      if (type === 'date') {
        const cur = rec.getValue({ fieldId: fieldId });
        const curIso = cur ? toIso(cur) : '';
        if (curIso !== newStr) {
          rec.setValue({ fieldId: fieldId, value: newStr ? isoToDate(newStr) : null });
          changes.push(fieldId + ': "' + curIso + '" -> "' + newStr + '"');
        }
        return;
      }

      if (['currency', 'currency2', 'float', 'integer', 'percent', 'rate'].indexOf(type) !== -1) {
        const cur = rec.getValue({ fieldId: fieldId });
        const curNum = (cur === '' || cur === null) ? '' : Number(cur);
        const amt = parseMoney(newStr).amount;            // "0.70 CAD" -> 0.70
        const newNum = amt === '' ? '' : Number(amt);
        if (curNum !== newNum) {
          rec.setValue({ fieldId: fieldId, value: newNum });
          changes.push(fieldId + ': "' + cur + '" -> "' + newNum + '"');
        }
        return;
      }

      // text / textarea / anything else
      const cur = rec.getValue({ fieldId: fieldId });
      const curStr = cur == null ? '' : String(cur);
      if (curStr !== newStr) {
        rec.setValue({ fieldId: fieldId, value: newStr });
        changes.push(fieldId + ': "' + curStr + '" -> "' + newStr + '"');
      }
    }

    /** "0.70 CAD" -> {amount:'0.70', currency:'CAD'};  "" -> {amount:'', currency:''} */
    function parseMoney(v) {
      const s = String(v || '').trim();
      if (!s) return { amount: '', currency: '' };
      const m = s.match(/^([\d.,]+)\s*([A-Za-z]{3})?$/);
      if (!m) return { amount: s, currency: '' };
      return { amount: m[1].replace(/,/g, ''), currency: (m[2] || '').toUpperCase() };
    }

    /** "Lopez Ceseña, Alfonso" -> {last:'Lopez Ceseña', first:'Alfonso'} */
    function splitName(s) {
      const i = s.indexOf(',');
      if (i === -1) return { last: s.trim(), first: '' };
      return { last: s.substring(0, i).trim(), first: s.substring(i + 1).trim() };
    }

    function isoToDate(iso) {
      const p = iso.split('-');
      return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    }

    function toIso(d) {
      const dt = d instanceof Date ? d : format.parse({ value: d, type: format.Type.DATE });
      const mm = ('0' + (dt.getMonth() + 1)).slice(-2);
      const dd = ('0' + dt.getDate()).slice(-2);
      return dt.getFullYear() + '-' + mm + '-' + dd;
    }

    function isEmpty(v) {
      return v === null || v === undefined || String(v).trim() === '' || v === 'null';
    }

    function findEmployeesByEmpNumber(empNum) {
      const ids = [];
      search.create({
        type: search.Type.EMPLOYEE,
        filters: [['custentity_tc_bamboo_id', 'is', empNum]],
        columns: ['internalid']
      }).run().getRange({ start: 0, end: 5 }).forEach((r) => ids.push(r.id));
      return ids;
    }

    return { getInputData, map, reduce, summarize };
  });