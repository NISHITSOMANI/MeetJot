#!/usr/bin/env python3
"""Script to save meeting session to database."""
import sys
import json
import os
from pathlib import Path
from models import create_meeting, get_database_path, get_all_meetings

def main():
    print(json.dumps({"log": "Starting save_meeting.py script"}))
    
    if len(sys.argv) < 5:
        error_msg = f"Missing arguments. Received {len(sys.argv)} args: {sys.argv}"
        print(json.dumps({"error": error_msg}))
        sys.exit(1)
    
    session_name = sys.argv[1]
    mic_audio_path = sys.argv[2] if sys.argv[2] else None
    system_audio_path = sys.argv[3] if sys.argv[3] else None
    duration = int(sys.argv[4]) if sys.argv[4] else None
    
    # Optional: transcript and decision output JSON file paths
    transcript_json_path = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] else None
    decision_output_json_path = sys.argv[6] if len(sys.argv) > 6 and sys.argv[6] else None
    payloads_json_path = sys.argv[7] if len(sys.argv) > 7 and sys.argv[7] else None
    
    # Read JSON files if provided
    transcript_json_str = None
    decision_output_json_str = None
    payloads_json_str = None
    
    if transcript_json_path and os.path.exists(transcript_json_path):
        try:
            with open(transcript_json_path, 'r', encoding='utf-8') as f:
                transcript_json_str = f.read()
            print(json.dumps({"log": f"Loaded transcript JSON from: {transcript_json_path}"}))
        except Exception as e:
            print(json.dumps({"warning": f"Failed to read transcript JSON: {str(e)}"}))
    
    if decision_output_json_path and os.path.exists(decision_output_json_path):
        try:
            with open(decision_output_json_path, 'r', encoding='utf-8') as f:
                decision_output_json_str = f.read()
            print(json.dumps({"log": f"Loaded decision output JSON from: {decision_output_json_path}"}))
        except Exception as e:
            print(json.dumps({"warning": f"Failed to read decision output JSON: {str(e)}"}))

    if payloads_json_path and os.path.exists(payloads_json_path):
        try:
            with open(payloads_json_path, 'r', encoding='utf-8') as f:
                payloads_json_str = f.read()
            print(json.dumps({"log": f"Loaded payloads JSON from: {payloads_json_path}"}))
        except Exception as e:
            print(json.dumps({"warning": f"Failed to read payloads JSON: {str(e)}"}))
    
    # Log database location
    db_path = get_database_path()
    print(json.dumps({"log": f"Database location: {db_path}"}))
    print(json.dumps({"log": f"Database exists: {os.path.exists(db_path)}"}))
    
    # Log input data
    print(json.dumps({
        "log": "Received data",
        "session_name": session_name,
        "mic_audio_path": mic_audio_path,
        "system_audio_path": system_audio_path,
        "duration": duration,
        "has_transcript": transcript_json_str is not None,
        "has_decision_output": decision_output_json_str is not None,
        "has_payloads": payloads_json_str is not None
    }))
    
    try:
        print(json.dumps({"log": "Attempting to save to database..."}))
        
        meeting_id = create_meeting(
            session_name=session_name,
            mic_audio_path=mic_audio_path,
            system_audio_path=system_audio_path,
            duration=duration,
            transcript_json=transcript_json_str,
            decision_output_json=decision_output_json_str,
            payloads_json=payloads_json_str
        )
        
        print(json.dumps({
            "log": "Meeting saved successfully",
            "meeting_id": meeting_id
        }))
        
        # Verify by retrieving all meetings
        all_meetings = get_all_meetings()
        print(json.dumps({
            "log": f"Total meetings in database: {len(all_meetings)}"
        }))
        
        # Log the saved meeting details
        saved_meeting = next((m for m in all_meetings if m['id'] == meeting_id), None)
        if saved_meeting:
            print(json.dumps({
                "log": "Verified saved meeting",
                "meeting": saved_meeting
            }))
        
        print(json.dumps({
            "success": True,
            "meeting_id": meeting_id,
            "database_path": db_path
        }))
        
    except Exception as e:
        error_msg = f"Error saving meeting: {str(e)}"
        print(json.dumps({"error": error_msg, "traceback": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()
