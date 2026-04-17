import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

export interface SkillGapResult {
  currentSkills: string[];
  missingSkills: string[];
  suggestedRole: string;
  marketDemand: number; // 0-100
  longTermGoal: string;
}

export interface DailyTask {
  id: string;
  title: string;
  description: string;
  category: 'learning' | 'coding' | 'soft-skills' | 'portfolio';
  timeEstimate: string;
  isCompleted: boolean;
}

export const analyzeSkills = async (resumeText: string): Promise<SkillGapResult> => {
  const prompt = `Analyze the following student profile/skills and provide a gap analysis.
  Profile: "${resumeText}"
  
  Focus on Indian Tier-2/3 student perspective. Suggest a realistic job role they can target.
  Market demand should be a number from 0 to 100 based on current Indian job market trends (e.g. Frontend, Backend, Data Science, etc.).`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          currentSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
          missingSkills: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedRole: { type: Type.STRING },
          marketDemand: { type: Type.NUMBER },
          longTermGoal: { type: Type.STRING }
        },
        required: ["currentSkills", "missingSkills", "suggestedRole", "marketDemand", "longTermGoal"]
      }
    }
  });

  return JSON.parse(response.text || '{}');
};

export const generateDailyTasks = async (goal: string, currentSkills: string[], missingSkills: string[]): Promise<DailyTask[]> => {
  const prompt = `Generate 3-5 daily tasks for a student whose goal is "${goal}". 
  Current skills: ${currentSkills.join(', ')}. 
  Missing skills to learn: ${missingSkills.join(', ')}.
  
  Make tasks practical, achievable in one day, and focused on building "Proof of Work".
  Mix learning with actual coding or project work.`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            category: { type: Type.STRING, enum: ['learning', 'coding', 'soft-skills', 'portfolio'] },
            timeEstimate: { type: Type.STRING }
          },
          required: ["id", "title", "description", "category", "timeEstimate"]
        }
      }
    }
  });

  const tasks = JSON.parse(response.text || '[]');
  return tasks.map((t: any) => ({ ...t, isCompleted: false }));
};

export const getMockInterviewFeedback = async (question: string, answer: string, role: string): Promise<{ score: number, feedback: string, modelAnswer: string }> => {
  const prompt = `Role: ${role}
  Question: ${question}
  Candidate Answer: "${answer}"
  
  Evaluate the answer based on technical accuracy and communication. 
  Provide feedback in a helpful, coaching tone for an Indian student. 
  If they used "Hinglish" or local context, handle it gracefully but encourage professional clarity.`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.NUMBER },
          feedback: { type: Type.STRING },
          modelAnswer: { type: Type.STRING }
        },
        required: ["score", "feedback", "modelAnswer"]
      }
    }
  });

  return JSON.parse(response.text || '{}');
};
