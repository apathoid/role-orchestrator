import {readFileSync} from 'node:fs';
if (process.argv[2] === 'early') process.exit(7);
readFileSync(0, 'utf8');
for (const event of [
  {type:'thread.started', thread_id:'fixture'},
  {type:'turn.started'},
  {type:'item.started', item:{id:'reasoning', type:'reasoning', text:'working'}},
  {type:'item.completed', item:{id:'message', type:'agent_message', text:'result'}},
  {type:'turn.completed'},
]) console.log(JSON.stringify(event));
