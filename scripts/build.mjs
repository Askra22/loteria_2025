import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist/assets", {recursive:true});
for(const path of ["index.html","styles.css","app.js","lottery-data.js","assets/winter.png"]){
  await copyFile(path, "dist/" + path);
}
console.log("Dashboard estático preparado en dist/");
