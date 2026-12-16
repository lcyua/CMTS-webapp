export type ShopPointMode='spend'|'earn';
type ShopPoints={price?:unknown;pointMode?:unknown};

/** Missing mode is the original spending-only catalog and request format. */
export function pointMode(record:ShopPoints):ShopPointMode{
 if(record.pointMode===undefined)return 'spend';
 if(record.pointMode!=='spend'&&record.pointMode!=='earn')throw Error('포인트 소모 또는 획득을 선택하세요.');
 return record.pointMode;
}

/** Stored prices remain magnitudes so existing spending records keep their meaning. */
export function shopPointDelta(record:ShopPoints):number{
 const mode=pointMode(record),amount=record.price;
 if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0||amount>100000||mode==='earn'&&amount===0)throw Error('포인트 금액 범위를 확인하세요.');
 return amount===0?0:mode==='earn'?amount:-amount;
}
export function formatShopPoints(record:ShopPoints):string{
 const delta=shopPointDelta(record);return `${delta>0?'+':''}${delta} P`;
}
