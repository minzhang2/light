import type { ChatKeyOption } from "./types";

const nonRequest = /^(?:怎么|如何|为什么|怎样|解释|介绍|教|不要|别|不需要|how|why|explain|don't)/u;
const aboutImages = /提示词|生成器|教程|步骤|代码|脚本|示例|接口|模型|工具|原理|费用|多少钱|价格|推荐|prompt|tutorial|code|\bapi\b/iu;
const editRequest = /^(?:把|将|给)?(?:这张|这个|所附|上传的|原)?(?:图像|图片|照片|图|相片|背景).{0,24}(?:换|改|变|修|调|加|去掉|去除|抹掉|裁剪|美化|重绘)|^(?:去背|抠图|修图|扩图|换背景|去除背景|重新绘制|edit (?:this|the) (?:photo|image))/u;
const drawRequest = /^(?:画(?!面|质|家|法|风|笔|布|廊|展|作)|绘制|绘画|作画|生图|出图|文生图|draw\b|paint\b)/u;
const imageSubject = /图片|图像|插画|海报|头像|壁纸|照片|图标|封面|漫画|logo|配图|效果图|示意图|张.{0,32}图|[幅的]画|风景画|油画|素描|水彩|表情包|设计图|概念图|背景图|写真|图$/u;
const englishRequest = /^(?:create|make|generate|design|render)\s+[^.\n]{0,64}\b(?:image|picture|illustration|photo|poster|logo|avatar|wallpaper|painting|icon|portrait)\b/u;

// A conservative local match keeps drafts private until the user sends the message.
export function imageIntent(input: string, hasAttachment: boolean) {
  const text = input.trim().toLowerCase()
    .replace(/^(?:请问|请你|请|麻烦你?|帮我|给我|能不能|可以|能否|我想要?|你能|再|直接|能帮我|为我|一下|please |[，,：:\s])+/u, "");
  if (!text || nonRequest.test(text) || aboutImages.test(text)) return false;
  if (hasAttachment && editRequest.test(text)) return true;
  if (drawRequest.test(text) || englishRequest.test(text)) return true;
  return /^(?:生成|做|设计|制作|创作|创建|输出|渲染|来)/u.test(text) && imageSubject.test(text.slice(0, 80));
}

export function automaticImageTarget(
  keys: ChatKeyOption[], current: ChatKeyOption, input: string, hasAttachment: boolean,
) {
  if (!imageIntent(input, hasAttachment)) return null;
  for (const key of [current, ...keys.filter((key) => key.id !== current.id)]) {
    const model = key.imageModels.find((id) => hasAttachment || !key.editModels.includes(id));
    if (model) return { key, model };
  }
  return null;
}
