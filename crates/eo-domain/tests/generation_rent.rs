use eo_domain::rent_rules::{assess,source_contributions};
use serde_json::json;
#[test]
fn generation_tariff_is_not_replaced_by_sales_income(){
 let rule=json!({"calculationType":"generationTariff","percent":"18","status":"pending","leaseEvidence":{"status":"missing"}});
 let result=assess(&rule,&json!({"generationKwh":"1000","feedInTariff":"5","incomeAmount":"9000"}));
 assert_eq!(result["baseRentRaw"],"900");
 let missing=assess(&rule,&json!({"generationKwh":"1000","incomeAmount":"9000"}));
 assert!(missing["baseRentRaw"].is_null());
 assert!(missing["missingInputs"].to_string().contains("躉購費率"));
 let rows=source_contributions(&rule,&[json!({"id":1,"docType":"renewableSurplus","kwh":"1000","unitPrice":"5","purchaseEnergyFee":"9000"})]);
 assert_eq!(rows[0]["sourceContributionRaw"],"900");
}
