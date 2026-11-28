console.log("start");
import("./encode.mjs").then(()=>console.log("loaded"),e=>console.log("err",e.message));
