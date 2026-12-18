/**
* @NApiVersion 2.x
* @NScriptType MapReduceScript
* @NModuleScope SameAccount
*
*
*/
define(['N/search', 'N/sftp','N/record', 'N/https', 'N/url', 'N/runtime','N/encode','N/log', 'N/file' ,  'N/https'],
/**
* @param {file} file
* @param {search} search
*/
function(search, sftp,record, https, url, runtime,encode,log,file,https) {


  function getInputData(context) {

    return search.create({
     type: "employee",
     filters:
     [
        ["image","isempty",""],
        // "AND",isnotempty
       // ["custentity_ds_bamboo_id","is",686]
     ],
     columns:
     [
        search.createColumn({
           name: "custentity_ds_bamboo_id",
           summary: "GROUP",
           label: "BambooHR ID"
        }),
        search.createColumn({
           name: "internalid",
           summary: "GROUP",
           label: "Internal ID"
        })
     ]
  });

  }

  function map(context) {

    try {

      var rowJson = JSON.parse(context.value);


      var empID = rowJson.values["GROUP(internalid)"].value
      var bambooID = rowJson.values["GROUP(custentity_ds_bamboo_id)"]

     // if (bambooID == '343') {

      var link = 'https://api.bamboohr.com/api/gateway.php/trusscore/v1/employees/'+ bambooID +'/photo/original'
      var authKey = https.createSecureString({ input: '{custsecret_tc_bamboo_key}:x' });
      authKey.convertEncoding({ fromEncoding: encode.Encoding.UTF_8, toEncoding: encode.Encoding.BASE_64 });
      var authHeader = https.createSecureString({ input: 'Basic ' });
      authHeader.appendSecureString({ secureString: authKey, keepEncoding: true });

      var photoResp = https.get({ url: link, headers: { 'Authorization': authHeader } });
      log.debug('Photo Response', photoResp.body);

      var filename = empID;

      var photoFileObj = file.create({
       name: filename,
       fileType: file.Type.JPGIMAGE,
       contents: photoResp.body,
        encoding:file.Encoding.UTF8,
       folder: 61017
     });
     var fileID = photoFileObj.save();
     log.debug('fileID', fileID);

     record.submitFields({type:'employee',id:empID,values:{image: fileID}})

  //  }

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


  return {
    getInputData: getInputData,
    map:map,
    reduce:reduce
  };

});
