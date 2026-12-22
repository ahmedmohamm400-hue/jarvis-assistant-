const commandGroups = {
  Planning: ['Plan my day','Plan my week','Set my top three priorities','Break a goal into steps','Build a time-blocked schedule','Create a morning routine','Create an evening routine','Prepare for tomorrow','Run a weekly review','Compare two decisions'],
  Work: ['Draft a professional email','Write a polite follow-up','Prepare a meeting agenda','Summarise meeting notes','Build a project plan','Create a risk checklist','Write a standard procedure','Delegate a workload','Draft a project update','Prepare a difficult conversation'],
  Career: ['Improve my CV','Write a tailored cover letter','Prepare for an interview','Practise interview questions','Compare two job offers','Plan a salary negotiation','Improve my LinkedIn profile','Build a career roadmap','Write a professional resignation','Find my transferable skills'],
  Research: ['Research a topic with sources','Compare available options','Check a factual claim','Find primary sources','Analyse a competitor','Explore a market','Find the latest developments','Explain a technical subject','Build a pros and cons table','Summarise a source'],
  Writing: ['Polish my writing','Make this text concise','Make this more professional','Make this more persuasive','Draft a social media post','Write a product description','Outline an article','Proofread my text','Translate and explain a text','Write a short script'],
  Learning: ['Create a learning plan','Explain a difficult concept simply','Quiz me on a topic','Create flashcards','Build a study timetable','Teach me step by step','Test my understanding','Practise a language with me','Explain a maths problem','Summarise study notes'],
  Money: ['Build a monthly budget','Review my expenses','Set a savings target','Plan a debt repayment schedule','Compare the cost of options','Evaluate a planned purchase','Calculate my hourly earnings','Prepare a tax document checklist','Create an invoice checklist','Build a cash-flow forecast'],
  Personal: ['Create a realistic weekly routine','Plan a productive weekend','Organise my priorities','Build a decluttering plan','Create a simple meal plan','Plan a training week','Prepare a travel checklist','Design a habit system','Make a household checklist','Reflect on a difficult decision'],
  Creative: ['Brainstorm business ideas','Validate a business concept','Create a brand direction','Generate campaign ideas','Build a content calendar','Plan a product launch','Create an advertising concept','Outline a presentation','Write a concise pitch','Develop a story concept'],
  Digital: ['Organise my digital files','Review my account security','Improve my password hygiene','Map an automation workflow','Write software requirements','Debug an error message','Review a code change','Audit a website experience','Plan a data backup','Review my privacy settings']
};
export const commandPrompts = Object.entries(commandGroups).flatMap(([category, titles]) => titles.map((title) => ({
  category, title,
  prompt: `Help me ${title.charAt(0).toLowerCase()}${title.slice(1)}. Give me a practical, structured result with clear next actions. Use sensible assumptions and state them; ask one concise question only if essential information is missing.`
})));

