import { GoogleGenAI } from "@google/genai";

const getClient = () => {
  const apiKey = process.env.API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
};

export const polishNote = async (rawText: string): Promise<string> => {
  const client = getClient();
  if (!client) throw new Error("API Key missing");

  try {
    const response = await client.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `你是一个专业的裁缝店助手。请将以下用户输入的简略改衣备注润色成清晰、专业的订单描述。保持简练。
      
      用户输入: "${rawText}"
      
      只需返回润色后的文本，不要包含其他对话。`,
    });
    return response.text.trim();
  } catch (error) {
    console.error("Gemini polish error:", error);
    return rawText; // Fallback to original
  }
};