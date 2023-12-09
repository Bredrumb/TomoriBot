const schedule = require('node-schedule');
const CharacterAI = require('node_characterai');
const characterAI = new CharacterAI();


module.exports = (client) => {

let active = false;

if(active){


// Complementary Go To Sleep! Function
const JackOFF = client.guilds.cache.get(process.env.JACKO_ID)
const genCH = client.channels.cache.get(process.env.GENERAL_ID)
const depriveCH = client.channels.cache.get(process.env.DEPRIVE_ID)
const everyOne = JackOFF.roles.everyone

const rule = new schedule.RecurrenceRule();
rule.hour = 13;     // -4, then it is PH time 9:30 as of now
rule.minute = 30;   // 13:30
rule.tz = 'Etc/UTC';

JackOFF.setName('Community');


// Activate Den at certain days only
/*
const date = new Date();
if(date.getDay() === 5 || date.getDay() === 6) {
    depriveCH.setName('「🔓」・12 AM Gaming');
    depriveCH.permissionOverwrites.edit(everyOne, {
        Connect: true
    })
} else {
    depriveCH.setName('Sleep early you Smeagol');
    depriveCH.permissionOverwrites.edit(everyOne, {
        Connect: false
    });
}
*/

const job = schedule.scheduleJob(rule, async function(){
    var { Rosemi } = require('../ready/initCHRAI.js');
    JackOFF.setName('Community (quiet hours)');

    let kickCount = 0;
    let hideCount = 0;
    
    const voicedMembers = JackOFF.members.cache.filter(member => member.voice.channel);
    for(const [memID, mem] of voicedMembers){
        if (mem.roles.cache.has(process.env.SLEEP_ID) && mem.voice.channelId !== process.env.DEPRIVE_ID){
        kickCount++;
        mem.voice.disconnect();
        }
        
        if (mem.roles.cache.has(process.env.SLEEP_ID) && mem.voice.channelId === process.env.DEPRIVE_ID){
            hideCount++;
        }

}
    // if (kickCount > 0) {
        genCH.send(`**It's nigh time to sleep <@&${process.env.SLEEP_ID}>!**`);
        genCH.send("*(or nigh time to do something more productive today!)*");
        genCH.send("https://pbs.twimg.com/media/FfP3U9OXwAAjmEi?format=jpg&name=4096x4096");
        genCH.send(`**${kickCount}** sleepy Smeagol/s have been detained!`);
        genCH.send(`**${hideCount}** sleepy Smeagol/s planning to sleep late in <#${process.env.DEPRIVE_ID}>...`);
        if (hideCount === 0) genCH.send(`Great! No sleepy Smeagol is planning to stay up late!`); 
    // }

    // Deprivation Den only active during certain days
    /*
    if(date.getDay() === 5 || date.getDay() === 6) {
        genCH.send(`**${hideCount}** sleepy Smeagol/s planning to sleep late in <#${process.env.DEPRIVE_ID}>...`);
        if (hideCount === 0) genCH.send(`Great! No sleepy Smeagol is planning to stay up late!`); 
    } 
    */

    


});
}
};