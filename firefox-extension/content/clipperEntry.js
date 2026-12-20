"use strict";(()=>{var $=new Set(["SCRIPT","STYLE","NOSCRIPT","SVG","IFRAME","NAV","FOOTER","ASIDE","HEADER","FORM","BUTTON","INPUT","SELECT","TEXTAREA","TEMPLATE","DIALOG"]);function f(e){return e.replace(/[ \t\r\n]+/g," ")}function h(e,o){if(!e)return"";try{return new URL(e,o).href}catch{return e}}function d(e,o,l=0){if(e.nodeType===3)return f(e.textContent||"");if(e.nodeType!==1)return"";let r=e,s=r.tagName.toUpperCase();if($.has(s)||r.getAttribute("aria-hidden")==="true")return"";let c=()=>Array.from(r.childNodes).map(t=>d(t,o,l)).join("");switch(s){case"H1":case"H2":case"H3":case"H4":case"H5":case"H6":{let t=Number(s.slice(1)),n=c().trim();return n?`

${"#".repeat(t)} ${n}

`:""}case"P":{let t=c().trim();return t?`

${t}

`:""}case"BR":return`  
`;case"HR":return`

---

`;case"STRONG":case"B":{let t=c().trim();return t?`**${t}**`:""}case"EM":case"I":{let t=c().trim();return t?`*${t}*`:""}case"CODE":{if(r.parentElement?.tagName.toUpperCase()==="PRE")return r.textContent||"";let t=(r.textContent||"").trim();return t?`\`${t.replace(/`/g,"\\`")}\``:""}case"PRE":{let t=r.querySelector("code"),n=(t?t.textContent:r.textContent)||"",i=(t?.className||r.className||"").match(/(?:language-|lang-)([a-z0-9_+-]+)/i);return`

\`\`\`${i?i[1]:""}
${n.replace(/^\n+|\n+$/g,"")}
\`\`\`

`}case"BLOCKQUOTE":{let t=c().trim();return t?`

${t.split(`
`).map(a=>`> ${a}`).join(`
`)}

`:""}case"A":{let t=c().trim(),n=h(r.getAttribute("href"),o);return t?!n||n.startsWith("javascript:")?t:`[${t}](${n})`:""}case"IMG":{let t=h(r.getAttribute("src"),o),n=(r.getAttribute("alt")||"image").trim();return!t||t.startsWith("data:image/svg")?"":`![${n}](${t})`}case"UL":case"OL":{let t=s==="OL",n=1,a=[];for(let i of Array.from(r.children)){if(i.tagName.toUpperCase()!=="LI")continue;let u="  ".repeat(l),g=t?`${n++}.`:"-",m=Array.from(i.childNodes).map(p=>d(p,o,l+1)).join("").replace(/\n{2,}/g,`
`).trim();m&&a.push(`${u}${g} ${m}`)}return a.length>0?`

${a.join(`
`)}

`:""}case"TABLE":{let t=Array.from(r.querySelectorAll("tr"));if(t.length===0)return"";let n=[];return t.forEach((a,i)=>{let u=Array.from(a.querySelectorAll("th, td")).map(g=>f(g.textContent||"").trim().replace(/\|/g,"\\|"));u.length!==0&&(n.push(`| ${u.join(" | ")} |`),i===0&&n.push(`| ${u.map(()=>"---").join(" | ")} |`))}),n.length>0?`

${n.join(`
`)}

`:""}default:return c()}}function x(e){let o=[e.querySelector("article"),e.querySelector("main"),e.querySelector('[role="main"]'),e.querySelector(".markdown-body"),e.querySelector(".post-content"),e.querySelector(".article-content"),e.body].filter(s=>s!==null),l=o[0]??e.documentElement,r=-1;for(let s of o){let c=(s.textContent||"").trim().length,t=s.querySelectorAll("p, h1, h2, h3, pre, li").length,n=c+t*40;n>r&&(r=n,l=s)}return l}function A(e,o,l){let r=e.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim()||e.querySelector("h1")?.textContent?.trim()||e.title?.trim()||"Clipped Page",s=new Date().toISOString(),c=(l||"").trim();if(c.length>0){let g=c.split(`
`).map(S=>`> ${S}`).join(`
`),m=[`# ${r}`,"",`Source: [${o}](${o})`,"",g].join(`
`),p=c.split(/\s+/).filter(Boolean).length;return{title:r,url:o,markdown:m,excerpt:c.slice(0,180),wordCount:p,createdAt:s}}let t=x(e),n=d(t,o).replace(/\n{3,}/g,`

`).trim(),a=[`# ${r}`,"",`Source: [${o}](${o})`,"",n||"_No readable content extracted._"].join(`
`),i=n.replace(/[#*_`>\[\]()]/g,"").replace(/\s+/g," ").trim(),u=i?i.split(/\s+/).length:0;return{title:r,url:o,markdown:a,excerpt:i.slice(0,180),wordCount:u,createdAt:s}}(()=>{let e=window.getSelection()?.toString()??"",o=A(document,window.location.href,e);return window.__naksaLastClip=o,o})();})();
