/**
 * @NApiVersion 2.x
 * @NScriptType MapReduceScript
 * @NModuleScope SameAccount
 *
 * GetEmployeeFromBambooHR  (script 1532)
 * BambooHR report 406 -> NetSuite employees
 *  - Active   : update the employee matched on custentity_ds_bamboo_id, or create it if missing
 *  - Inactive : tick custentity_tc_inactivated_bamboo
 * BambooHR API key is read from API Secret: custsecret_tc_bamboo_key
 *
 * Lookups (existing employee, supervisor, department) are done once in getInputData
 * instead of 6 searches per employee in map.
 */
define(['N/search', 'N/record', 'N/https', 'N/encode', 'N/log'],
function (search, record, https, encode, log) {

  var REPORT_ID = 406;
  var REPORT_URL = 'https://api.bamboohr.com/api/gateway.php/trusscore/v1/reports/' + REPORT_ID + '?format=json';
  var SKIP_INACTIVE_EMP_ID = '586';

  var SUBSIDIARY_REFRENCE_TABLE = {
    TCC: 6,   // TCC
    BTO: 10,  // TSC : 4B2
    TCU: 12,  // TSC : 4B2 : TCU
    TRE: 11,  // TSC : 4B2 : TRE
    ONI: 4,   // TSC : ONI
    TCA: 5,   // TSC : TCA
    TSC: 13   // TSC
  };

  var LOCATION_REFRENCE_TABLE = {
    'Palmerston': 18,                    // Palmerston - Main
    'Kitchener': 43,
    'Calgary': 11,                       // Calgary - Main
    'Dayton': 28,                        // Dayton main
    'QC-Remote': 46,
    'US - Remote': 47,
    'ON-Remote': 44,
    'Kitchener Experience Center': 42,
    'AB-Remote': 41
  };

  var SHIFTS = ['Red', 'Blue', 'Green', 'Yellow'];

  /** Builds "Basic base64(<key>:x)" from the API Secret - the key is never visible to the script. */
  function getAuthHeader() {
    var authKey = https.createSecureString({ input: '{custsecret_tc_bamboo_key}:x' });
    authKey.convertEncoding({ fromEncoding: encode.Encoding.UTF_8, toEncoding: encode.Encoding.BASE_64 });
    var authHeader = https.createSecureString({ input: 'Basic ' });
    authHeader.appendSecureString({ secureString: authKey, keepEncoding: true });
    return authHeader;
  }

  // ---------------------------------------------------------------------
  // GET INPUT DATA
  // ---------------------------------------------------------------------
  function getInputData() {
    var resp = https.get({ url: REPORT_URL, headers: { Authorization: getAuthHeader() } });
    log.debug('API Response Code', resp.code);

    if (resp.code != 200) {
      log.error('Failed to fetch BambooHR data', 'HTTP Code: ' + resp.code + ', Response Body: ' + resp.body);
      return [];
    }

    var bodyData;
    try {
      bodyData = JSON.parse(resp.body);
    } catch (e) {
      log.error('Invalid JSON response', resp.body);
      return [];
    }

    var employees = bodyData.employees || [];
    log.audit('Employees Count', employees.length);

    // Lookups done once for the whole run.
    var empMaps = getEmployeeMaps();
    var deptCache = {};

    var out = [];
    for (var i = 0; i < employees.length; i++) {
      var e = employees[i];
      var dept = e.department;

      if (!isEmpty(dept) && !deptCache.hasOwnProperty(dept)) {
        deptCache[dept] = getDepartmentID(dept);
      }

      out.push({
        empID: e.id,
        employeeNumber: e.employeeNumber,
        customPayrollNumber: e.customPayrollNumber,
        firstName: e.firstName,
        lastName: e.lastName,
        jobTitle: e.jobTitle,
        department: dept,
        division: e.division,
        location: e.location,
        supervisorId: e.supervisorId,
        workEmail: e.workEmail,
        status: e.status,
        team: e.team,
        // pre-resolved NetSuite ids
        nsEmpId: empMaps.byDsId[key(e.id)] || null,
        nsSupervisorId: isEmpty(e.supervisorId) ? null : (empMaps.byTcId[key(e.supervisorId)] || null),
        nsDepartmentId: isEmpty(dept) ? null : deptCache[dept]
      });
    }

    return out;
  }

  // ---------------------------------------------------------------------
  // MAP - one BambooHR employee per call
  // ---------------------------------------------------------------------
  function map(context) {
    var v = JSON.parse(context.value);

    try {
      if (v.status == 'Active') {
        var emp = null;

        if (isEmpty(v.nsEmpId) && !isEmpty(v.division)) {
          // ----- Create -----
          emp = record.create({ type: 'employee' });
          emp.setValue({ fieldId: 'subsidiary', value: getSubsidiary(v.division) });
          if (LOCATION_REFRENCE_TABLE[v.location]) {
            emp.setValue({ fieldId: 'location', value: LOCATION_REFRENCE_TABLE[v.location] });
          }
        } else if (!isEmpty(v.nsEmpId)) {
          // ----- Update -----
          emp = record.load({ type: 'employee', id: v.nsEmpId, isDynamic: true });
        }

        if (emp) {
          emp.setValue({ fieldId: 'custentity_tc_bamboo_emp_num', value: v.customPayrollNumber });
          emp.setValue({ fieldId: 'firstname', value: v.firstName });
          emp.setValue({ fieldId: 'lastname', value: v.lastName });
          emp.setValue({ fieldId: 'title', value: v.jobTitle });
          emp.setValue({ fieldId: 'custentity_tc_bamboo_id', value: v.employeeNumber });
          emp.setValue({ fieldId: 'custentity_ds_bamboo_id', value: v.empID });
          emp.setText({ fieldId: 'custentity_tc_emp_division', text: v.division });

          if (!isEmpty(v.supervisorId)) {
            // supervisor may have been created earlier in this same run -> fall back to a live lookup
            var supId = v.nsSupervisorId || getSuperVisorID(v.supervisorId);
            if (supId) emp.setValue({ fieldId: 'supervisor', value: supId });
          }

          if (!isEmpty(v.workEmail)) {
            emp.setValue({ fieldId: 'email', value: v.workEmail });
          }

          if (!isEmpty(v.department) && v.nsDepartmentId) {
            emp.setValue({ fieldId: 'department', value: v.nsDepartmentId });
          }

          emp.setText({ fieldId: 'custentity_tc_shift', text: SHIFTS.indexOf(v.team) !== -1 ? v.team : '' });

          var savedId = emp.save();
          log.audit('Employee saved', 'NS ' + savedId + ' / Bamboo ' + v.empID + ' (' + v.firstName + ' ' + v.lastName + ')');
        }
      }

      if (v.status == 'Inactive' && v.empID != SKIP_INACTIVE_EMP_ID && v.nsEmpId) {
        record.submitFields({ type: 'employee', id: v.nsEmpId, values: { custentity_tc_inactivated_bamboo: true } });
        log.audit('Employee flagged inactive', 'NS ' + v.nsEmpId + ' / Bamboo ' + v.empID);
      }

    } catch (e) {
      log.error('Bamboo ' + v.empID + ' (' + v.firstName + ' ' + v.lastName + ')', e);
    }
  }

  function summarize(summary) {
    if (summary.inputSummary.error) log.error('getInputData error', summary.inputSummary.error);
    summary.mapSummary.errors.iterator().each(function (k, err) {
      log.error('Map error ' + k, err);
      return true;
    });
    log.audit('GetEmployeeFromBambooHR - done', 'Usage: ' + summary.usage + ', Yields: ' + summary.yields);
  }

  // ---------------------------------------------------------------------
  // HELPERS
  // ---------------------------------------------------------------------

  function getSubsidiary(division) {
    if (division.indexOf('ON') != -1) return SUBSIDIARY_REFRENCE_TABLE.TCC;
    if (division.indexOf('OH') != -1) return SUBSIDIARY_REFRENCE_TABLE.TCU;
    if (division.indexOf('AB') != -1) return SUBSIDIARY_REFRENCE_TABLE.TCA;
    return SUBSIDIARY_REFRENCE_TABLE.TSC;
  }

  function key(v) {
    return String(v).trim().toLowerCase();
  }

  /**
   * One search for all employees:
   *  byDsId : custentity_ds_bamboo_id -> internal id   (existing-employee match)
   *  byTcId : custentity_tc_bamboo_id -> internal id   (supervisor match)
   * Last match wins, same as the old search loops.
   */
  function getEmployeeMaps() {
    var maps = { byDsId: {}, byTcId: {} };
    var paged = search.create({
      type: 'employee',
      filters: [
        ['custentity_ds_bamboo_id', 'isnotempty', ''],
        'OR',
        ['custentity_tc_bamboo_id', 'isnotempty', '']
      ],
      columns: [
        search.createColumn({ name: 'internalid', sort: search.Sort.ASC }),
        'custentity_ds_bamboo_id',
        'custentity_tc_bamboo_id'
      ]
    }).runPaged({ pageSize: 1000 });

    paged.pageRanges.forEach(function (pr) {
      paged.fetch({ index: pr.index }).data.forEach(function (r) {
        var ds = r.getValue('custentity_ds_bamboo_id');
        var tc = r.getValue('custentity_tc_bamboo_id');
        if (!isEmpty(ds)) maps.byDsId[key(ds)] = r.id;
        if (!isEmpty(tc)) maps.byTcId[key(tc)] = r.id;
      });
    });
    return maps;
  }

  /** Live supervisor lookup - only used if the supervisor wasn't found at the start of the run. */
  function getSuperVisorID(bambooEmpNumber) {
    var id = null;
    search.create({
      type: 'employee',
      filters: [['custentity_tc_bamboo_id', 'is', bambooEmpNumber]],
      columns: ['internalid']
    }).run().each(function (r) {
      id = r.id;
      return true;
    });
    return id;
  }

  /** Same department match as before ("name contains", last result wins). Called once per department name. */
  function getDepartmentID(name) {
    var id = null;
    search.create({
      type: 'department',
      filters: [['name', 'contains', name]],
      columns: ['internalid']
    }).run().each(function (r) {
      id = r.getValue('internalid');
      return true;
    });
    return id;
  }

  function isEmpty(value) {
    return value === null || value === undefined || value === '' || value === ' ' || value === 'null';
  }

  return {
    getInputData: getInputData,
    map: map,
    summarize: summarize
  };
});