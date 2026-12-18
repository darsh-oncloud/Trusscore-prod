/**
* @NApiVersion 2.x
* @NScriptType MapReduceScript
* @NModuleScope SameAccount
*
*
*/
define(['N/search', 'N/sftp','N/record', 'N/https', 'N/url', 'N/runtime','N/encode','N/log'],
/**
* @param {file} file
* @param {search} search
*/
function(search, sftp,record, https, url, runtime,encode,log) {

  var departmentID;

  var SUBSIDIARY_REFRENCE_TABLE = {
    TCC	: 6,//'TCC',
    BTO	: 10,//'TSC : 4B2',
    TCU : 12,//"TSC : 4B2 : TCU",
    TRE :	11,//"TSC : 4B2 : TRE",
    ONI : 4,//"TSC : ONI",
    TCA : 5,//"TSC : TCA",
    TSC : 13,//"TSC"
  }

  var LOCATION_REFRENCE_TABLE = {
    'Palmerston' : 18,//Palmerston - Main
    'Kitchener' :43,
    'Calgary' : 11,//Calgary - Main
    'Dayton' : 28,//Dayton main
    'QC-Remote'	: 46,
    'US - Remote':47,
    'ON-Remote':44,
    'Kitchener Experience Center':42,
    'AB-Remote':41,
  }

  var shifttable = {
    Red: 1,
    Blue: 2,
    Green: 3,
    Yellow: 4,
  }

  

  // function getInputData(context) {
  //     log.debug({title:'shifttable',details:shifttable});


  //   var ArrayObject = [];
  //   var apikey = 'f679b00601d656ee3ad2b44b9876fa5d3e398a51';
  //   var finalAPI = apikey + ":x@";
  //   var joel_report = 406;//393

  //   var dataULR = "https://"+finalAPI+"api.bamboohr.com/api/gateway.php/trusscore/v1/reports/406?format=json";
  //   log.debug({title:'dataULR',details:dataULR});

  //   var resp = https.get({
  //     url:dataULR
  //   });
  //   log.debug({title:'resp',details:resp})

  //   var bodyData = JSON.parse(resp.body);
  //       log.debug({title:'bodyData',details:bodyData})

  //   var values = bodyData['employees']
  //   log.debug({title:'values',details:values})

  //   for (var i = 0; i < values.length; i++) { 
  //     var newobj = {   
  //     empID : values[i].id,    
  //     employeeNumber : values[i].employeeNumber,
  //     customPayrollNumber : values[i].customPayrollNumber,
  //     firstName : values[i].firstName,
  //     lastName : values[i].lastName,
  //     jobTitle : values[i].jobTitle,
  //     department : values[i].department,
  //     division : values[i].division,
  //     location : values[i].location,
  //     supervisorId : values[i].supervisorId,
  //     workEmail : values[i].workEmail,
  //     status : values[i].status,
  //     team : values[i].team,
  //   }
  //   ArrayObject.push(newobj)

  //     }

  //     log.debug({title:'ArrayObject',details:ArrayObject})

    

    
 
  //   //ArrayObject.push(resp)

  //   return ArrayObject;
  // }

  function getInputData(context) {
  log.debug({ title: 'shifttable', details: shifttable });

  var ArrayObject = [];
  var reportId = 406;

  var authKey = https.createSecureString({ input: '{custsecret_tc_bamboo_key}:x' });
  authKey.convertEncoding({ fromEncoding: encode.Encoding.UTF_8, toEncoding: encode.Encoding.BASE_64 });
  var authHeader = https.createSecureString({ input: 'Basic ' });
  authHeader.appendSecureString({ secureString: authKey, keepEncoding: true });

  var headers = {
    Authorization: authHeader
  };

  var dataURL = 'https://api.bamboohr.com/api/gateway.php/trusscore/v1/reports/' + reportId + '?format=json';

  var resp = https.get({
    url: dataURL,
    headers: headers
  });

  log.debug({ title: 'API Response Code', details: resp.code });

  if (resp.code != 200) {
    log.error({
      title: 'Failed to fetch BambooHR data',
      details: 'HTTP Code: ' + resp.code + ', Response Body: ' + resp.body
    });
    return [];
  }

  var bodyData;
  try {
    bodyData = JSON.parse(resp.body);
  } catch (e) {
    log.error({ title: 'Invalid JSON response', details: resp.body });
    return [];
  }

  var values = bodyData['employees'];
  log.debug({ title: 'Employees Count', details: values.length });

  for (var i = 0; i < values.length; i++) {
    var newobj = {
      empID: values[i].id,
      employeeNumber: values[i].employeeNumber,
      customPayrollNumber: values[i].customPayrollNumber,
      firstName: values[i].firstName,
      lastName: values[i].lastName,
      jobTitle: values[i].jobTitle,
      department: values[i].department,
      division: values[i].division,
      location: values[i].location,
      supervisorId: values[i].supervisorId,
      workEmail: values[i].workEmail,
      status: values[i].status,
      team: values[i].team
    };
    ArrayObject.push(newobj);
  }

  log.debug({ title: 'Final Employee Array', details: ArrayObject });

  return ArrayObject;
}


  function map(context) {

    var internalidItem;
    var internalidBIN;
    var workorder;

    var employeeCreatione;

  try {

      var values = JSON.parse(context.value);
      log.debug({title:'rowJson',details:values})

    
        var empID = values.empID;    
        var employeeNumber = values.employeeNumber;
        var customPayrollNumber = values.customPayrollNumber;
        var firstName = values.firstName;
        var lastName = values.lastName;
        var jobTitle = values.jobTitle;
        var department = values.department;
        var division = values.division;
        var location = values.location;
        var supervisorId = values.supervisorId;
        var workEmail = values.workEmail;
        var status = values.status;
        var team = values.team;
          log.debug({title:'team',details:team})


        if(status == "Active"){
    
          var employeeIsThere = getEmployeeID(empID);
          log.debug({title:'employeeIsThere',details:employeeIsThere})
          log.debug({title:'division',details:division})
    
    
          if(isEmpty(employeeIsThere) && !isEmpty(division)){
    
            employeeCreatione = record.create({
              type: 'employee'
            });
    
    
    
            if(division.indexOf('ON') != -1){
              log.debug({title:'Ontario Subsidiary',details:'Ontario Subsidiary'})
              //employeeCreatione.setValue({fieldId:'subsidiary',value:17});
              employeeCreatione.setValue({fieldId:'subsidiary',value:SUBSIDIARY_REFRENCE_TABLE.TCC});
    
            }
            else if(division.indexOf('OH') != -1){
              log.debug({title:'OH Subsidiary',details:'OH Subsidiary'})
              //employeeCreatione.setValue({fieldId:'subsidiary',value:23});
              employeeCreatione.setValue({fieldId:'subsidiary',value:SUBSIDIARY_REFRENCE_TABLE.TCU});
    
            }
            else if(division.indexOf('AB') != -1){
              log.debug({title:'AB Subsidiary',details:'AB Subsidiary'})
              //  employeeCreatione.setValue({fieldId:'subsidiary',value:16});
              employeeCreatione.setValue({fieldId:'subsidiary',value:SUBSIDIARY_REFRENCE_TABLE.TCA});
    
            }else{
              //  employeeCreatione.setValue({fieldId:'subsidiary',value:1});
              employeeCreatione.setValue({fieldId:'subsidiary',value:SUBSIDIARY_REFRENCE_TABLE.TSC});
    
            }
                  employeeCreatione.setValue({fieldId:'location',value:LOCATION_REFRENCE_TABLE[location]});

    
          }else{
    
            if(!isEmpty(employeeIsThere)){
                employeeCreatione = record.load({type:'employee',id:employeeIsThere,isDynamic:true})
    
            }else{
              employeeCreatione = ''
            }
    
    
          }
    
          // employeeCreatione.setValue({fieldId:'autoname',value:false})
          // employeeCreatione.setValue({fieldId:'entityid',value:employeeNumber})
          if(employeeCreatione){
            employeeCreatione.setValue({fieldId:'custentity_tc_bamboo_emp_num',value:customPayrollNumber});
            employeeCreatione.setValue({fieldId:'firstname',value:firstName});
            employeeCreatione.setValue({fieldId:'lastname',value:lastName});
            employeeCreatione.setValue({fieldId:'title',value:jobTitle});
            // if(employeeIsThere != 29 || employeeIsThere != 30){
            //   employeeCreatione.setValue({fieldId:'location',value:LOCATION_REFRENCE_TABLE[location]});
            // }
            employeeCreatione.setValue({fieldId:'custentity_tc_bamboo_id',value:employeeNumber})
            employeeCreatione.setValue({fieldId:'custentity_ds_bamboo_id',value:empID})

            employeeCreatione.setText({fieldId:'custentity_tc_emp_division',text:division});
    
            if(!isEmpty(supervisorId)){
              supervisorId = getSuperVisorID(supervisorId);
              log.debug({title:'supervisorId',details:supervisorId})
    
              employeeCreatione.setValue({fieldId:'supervisor',value:supervisorId});
            }
    
    
            if(!isEmpty(workEmail)){
              employeeCreatione.setValue({fieldId:'email',value:workEmail});
            }
            log.debug({title:'department',details:department})
    
    
            if(!isEmpty(department)){
              departmentID = getDepartmentID(department);
              log.debug({title:"departmentID",details:departmentID})
              var data = departmentID;
              employeeCreatione.setValue({fieldId:'department',value:departmentID});
              //employeeCreatione.setText({fieldId:'department',text:'100 - Board/Executive'})
            }
    
            if (team == 'Red' || team == 'Blue' ||team == 'Green' ||team == 'Yellow') {
    
            employeeCreatione.setText({fieldId:'custentity_tc_shift',text:team});
            }else{
            employeeCreatione.setText({fieldId:'custentity_tc_shift',text:''});

            }
            var emprec = employeeCreatione.save();
            log.debug('emprec', emprec);

            var remainingUsage = runtime.getCurrentScript().getRemainingUsage();
        log.debug('Remaining Script Usage: ' + remainingUsage);
          }
        }
        if (status == "Inactive" &&  empID != '586') {

          var internalidemp = getEmployeeID(empID)   
          log.debug('dhruv log',internalidemp)
          if (internalidemp) {       
            record.submitFields({type:'employee',id:internalidemp,values: {custentity_tc_inactivated_bamboo:true}}) 
          } 
        }
    
        netsuiteEmpID = '';
        log.debug({title:'employeeCreatione',details:employeeCreatione})
      
    } catch (e) {
      log.error({title:'error',details:e})
    }


  }



  /**
  * Executes when the reduce entry point is triggered and applies to each group.
  *
  * @param {ReduceSummary} context - Data collection containing the groups to process through the reduce stage
  * @since 2015.1
  */
  function reduce(context) {


  }
  function isEmpty(value) {
    if (value === null) {
      return true;
    } else if (value === undefined) {
      return true;
    } else if (value === '') {
      return true;
    } else if (value === ' ') {
      return true;
    } else if (value === 'null') {
      return true;
    } else {
      return false;
    }
  }

  function getEmployeeID(empID){
    var netsuiteEmpID;

    var employeeSearchObj = search.create({
      type: "employee",
      filters:
      [
        ["custentity_ds_bamboo_id","is",empID]
      ],
      columns:
      [
        search.createColumn({name: "internalid", label: "Internal ID"})
      ]
    });
    var searchResultCount = employeeSearchObj.runPaged().count;
    log.debug("employeeSearchObj result count",searchResultCount);
    employeeSearchObj.run().each(function(result){

      netsuiteEmpID = result.getValue({name:'internalid'});
      log.debug({title:'netsuiteEmpID',details:netsuiteEmpID})

      return true;
    });
    return netsuiteEmpID;
  }

  function getSuperVisorID(empID){
    var netsuiteEmpID;

    var employeeSearchObj = search.create({
      type: "employee",
      filters:
      [
        ["custentity_tc_bamboo_id","is",empID]
      ],
      columns:
      [
        search.createColumn({name: "internalid", label: "Internal ID"})
      ]
    });
    var searchResultCount = employeeSearchObj.runPaged().count;
    log.debug("employeeSearchObj result count",searchResultCount);
    employeeSearchObj.run().each(function(result){

      netsuiteEmpID = result.getValue({name:'internalid'});
      log.debug({title:'netsuiteEmpID',details:netsuiteEmpID})

      return true;
    });
    return netsuiteEmpID;
  }

  function groupByItem(list, key){
    return list.reduce(function(rv, x) {
      (rv[x[key]] = rv[x[key]] || []).push(x);
      return rv;
    }, {});
  }

  function fineEmployeeInNetSuite(employeeNumber){
    var netsuiteEmpID;
    log.debug({title:'employeeNumber',details:employeeNumber})

    var employeeSearchObj = search.create({
      type: "employee",
      filters:
      [
        ["custentity_tc_bamboo_emp_num","is",parseInt(employeeNumber)]
      ],
      columns:
      [
        search.createColumn({name: "internalid", label: "Internal ID"})
      ]
    });
    var searchResultCount = employeeSearchObj.runPaged().count;
    log.debug("employeeSearchObj result count",searchResultCount);
    employeeSearchObj.run().each(function(result){
      netsuiteEmpID = result.getValue({name:'internalid'})
      return true;
    });
    log.debug({title:'netsuiteEmpID',details:netsuiteEmpID})
    return true;
  }

  function getDepartmentID(name){

    var departmentSearchObj = search.create({
      type: "department",
      filters:
      [
        ["name","contains",name]
      ],
      columns:
      [
        search.createColumn({
          name: "internalid",
          label: "Internal Id"
        })
      ]
    });
    var searchResultCount = departmentSearchObj.runPaged().count;
    log.debug("departmentSearchObj result count",searchResultCount);
    departmentSearchObj.run().each(function(result){

      departmentID = result.getValue({name:'internalid'})

      return true;
    });
    return departmentID;
  }

  return {
    getInputData: getInputData,
    map:map,
    reduce:reduce
  };

});
