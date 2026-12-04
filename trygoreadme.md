python -m venv venv
venv\Scripts\activate


cd backend
pip install -r requirements.txt
uvicorn server:app --reload